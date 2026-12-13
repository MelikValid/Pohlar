// ============================================================================
// POHLAR DISCORD BOT — COMPLETE SINGLE-FILE BUILD (v1.1 — Management Update)
// Stack: Node.js 20+, discord.js v14, PostgreSQL, dotenv
// Includes: 38 original cmds + 6 add-ons + 10 management cmds + chatbot
//
// Run: node pohlar.js deploy   (register commands once)
//      node pohlar.js          (start bot)
// ============================================================================

require('dotenv').config();
const {
  Client, GatewayIntentBits, Partials, Collection,
  REST, Routes,
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ChannelSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  ChannelType, PermissionFlagsBits, PermissionsBitField, ActivityType,
  MessageFlags, AttachmentBuilder
} = require('discord.js');
const { Pool } = require('pg');
const os = require('os');

// ----------------------------------------------------------------------------
// CONFIG
// ----------------------------------------------------------------------------
const CONFIG = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID || null,
  databaseUrl: process.env.DATABASE_URL,
  botOwnerId: process.env.BOT_OWNER_ID,
  colors: { primary: 0x5865f2, success: 0x57f287, danger: 0xed4245, warning: 0xfee75c, info: 0x5865f2, neutral: 0x2b2d31 }
};
const EPHEMERAL = { flags: MessageFlags.Ephemeral };
const BOOT_TIME = Date.now();

// ----------------------------------------------------------------------------
// DATABASE
// ----------------------------------------------------------------------------
const pool = new Pool({ connectionString: CONFIG.databaseUrl, max: 10 });
const q = (text, params) => pool.query(text, params);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS guild_config (
  guild_id TEXT PRIMARY KEY,
  log_mod_channel TEXT, log_security_channel TEXT, log_ticket_channel TEXT,
  log_member_channel TEXT, log_general_channel TEXT,
  welcome_channel TEXT, welcome_config JSONB DEFAULT '{}',
  farewell_channel TEXT, farewell_config JSONB DEFAULT '{}',
  verify_channel TEXT, verify_config JSONB DEFAULT '{}',
  verified_role TEXT, unverified_role TEXT, autorole JSONB DEFAULT '[]',
  ticket_category TEXT, ticket_panel_channel TEXT, ticket_panel_message TEXT,
  ticket_support_roles JSONB DEFAULT '[]', ticket_config JSONB DEFAULT '{}',
  suggestion_channel TEXT, moderator_roles JSONB DEFAULT '[]', owner_role TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS panels (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, type TEXT NOT NULL,
  config JSONB NOT NULL, message_id TEXT, channel_id TEXT,
  active BOOLEAN DEFAULT TRUE, updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS mod_cases (
  case_id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, action TEXT NOT NULL,
  target_id TEXT NOT NULL, moderator_id TEXT NOT NULL, reason TEXT,
  duration BIGINT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS warnings (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL, reason TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tickets (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL, category TEXT, claimed_by TEXT, status TEXT DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT NOW(), closed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS honeypot_incidents (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL, action_taken TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS security_settings (
  guild_id TEXT PRIMARY KEY,
  antispam JSONB DEFAULT '{"enabled":false,"threshold":5,"window":5000,"timeout":600000,"exemptRoles":[]}',
  antiraid JSONB DEFAULT '{"enabled":false,"threshold":10,"window":10000,"autoLockdown":false}',
  antinuke JSONB DEFAULT '{"enabled":false,"channelDeleteThreshold":3,"roleDeleteThreshold":3,"trustedUsers":[]}',
  honeypot JSONB DEFAULT '{"enabled":false,"channels":[],"punishment":"ban","trustedRoles":[]}',
  automod JSONB DEFAULT '{"enabled":false}'
);
CREATE TABLE IF NOT EXISTS polls (
  message_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  question TEXT NOT NULL, options JSONB NOT NULL, votes JSONB DEFAULT '{}',
  closed BOOLEAN DEFAULT FALSE, creator_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS suggestions (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, message_id TEXT,
  author_id TEXT NOT NULL, content TEXT NOT NULL, status TEXT DEFAULT 'pending',
  reviewed_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS afk (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS reminders (
  id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL, content TEXT NOT NULL, due_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(due_at);
CREATE TABLE IF NOT EXISTS bot_presence (
  id INT PRIMARY KEY DEFAULT 1,
  status TEXT DEFAULT 'online',
  activity_type TEXT,
  activity_text TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS bug_reports (
  id SERIAL PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  reporter_tag TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  guild_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  attachment_url TEXT,
  status TEXT DEFAULT 'open',
  dev_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bug_reports_status ON bug_reports(status);
CREATE TABLE IF NOT EXISTS dev_config (
  id INT PRIMARY KEY DEFAULT 1,
  bug_report_channel TEXT
);
`;
await_ensure_dev_config = () => q(`INSERT INTO dev_config (id) VALUES (1) ON CONFLICT DO NOTHING`);

async function getGuildConfig(guildId) {
  let res = await q('SELECT * FROM guild_config WHERE guild_id=$1', [guildId]);
  if (res.rows[0]) return res.rows[0];
  await q('INSERT INTO guild_config (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [guildId]);
  res = await q('SELECT * FROM guild_config WHERE guild_id=$1', [guildId]);
  return res.rows[0];
}
async function updateGuildConfig(guildId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const set = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
  await q(`UPDATE guild_config SET ${set} WHERE guild_id=$1`, [guildId, ...keys.map(k => fields[k])]);
}
async function getSecurity(guildId) {
  await q('INSERT INTO security_settings (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [guildId]);
  const res = await q('SELECT * FROM security_settings WHERE guild_id=$1', [guildId]);
  return res.rows[0];
}
async function updateSecurity(guildId, key, value) {
  await q('INSERT INTO security_settings (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [guildId]);
  await q(`UPDATE security_settings SET ${key}=$2 WHERE guild_id=$1`, [guildId, value]);
}

// ----------------------------------------------------------------------------
// EMBEDS
// ----------------------------------------------------------------------------
const E = {
  base: (desc, color = CONFIG.colors.primary) => new EmbedBuilder().setColor(color).setDescription(desc),
  ok: (desc, title = 'Success') => new EmbedBuilder().setColor(CONFIG.colors.success).setTitle(`✅ ${title}`).setDescription(desc),
  err: (desc, title = 'Error') => new EmbedBuilder().setColor(CONFIG.colors.danger).setTitle(`❌ ${title}`).setDescription(desc),
  warn: (desc, title = 'Warning') => new EmbedBuilder().setColor(CONFIG.colors.warning).setTitle(`⚠️ ${title}`).setDescription(desc),
  info: (desc, title = null) => { const e = new EmbedBuilder().setColor(CONFIG.colors.info).setDescription(desc); if (title) e.setTitle(title); return e; }
};

// ----------------------------------------------------------------------------
// LOGGING
// ----------------------------------------------------------------------------
async function logTo(guild, type, embed) {
  if (!guild) return;
  try {
    const cfg = await getGuildConfig(guild.id);
    const map = { mod: 'log_mod_channel', security: 'log_security_channel', ticket: 'log_ticket_channel', member: 'log_member_channel', general: 'log_general_channel' };
    const ch = guild.channels.cache.get(cfg[map[type]]);
    if (ch?.isTextBased()) await ch.send({ embeds: [embed] });
  } catch (e) { console.error('logTo:', e.message); }
}
async function logMod(guild, action, target, moderator, reason, caseId) {
  const e = new EmbedBuilder().setColor(CONFIG.colors.danger).setTitle(`Moderation: ${action}`)
    .addFields(
      { name: 'Target', value: `${target.tag || target.username || target} (${target.id || ''})`, inline: true },
      { name: 'Moderator', value: `${moderator.tag || moderator.username || moderator} (${moderator.id || ''})`, inline: true },
      { name: 'Reason', value: reason || 'No reason provided' }
    ).setTimestamp();
  if (caseId) e.setFooter({ text: `Case #${caseId}` });
  return logTo(guild, 'mod', e);
}
async function logSecurity(guild, title, description) {
  return logTo(guild, 'security', new EmbedBuilder().setColor(CONFIG.colors.warning).setTitle(`🛡️ ${title}`).setDescription(description).setTimestamp());
}

// ----------------------------------------------------------------------------
// PERMISSIONS
// ----------------------------------------------------------------------------
const RESTRICTED = new Set([
  'setup','panelsetup','honeypotsetup','modlogs','antispam','antiraid','antinuke','automod',
  'lockall','unlockall','lockdown','unlockdown','say',
  'leave','serverlist','setstatus','bugs'
]);
const OWNER_ONLY = new Set(['leave','serverlist','bugs']);
const MOD_COMMANDS = new Set(['ban','kick','timeout','untimeout','warn','warnings','clearwarnings','purge','slowmode','lock','unlock','nickname','cases','softban','modstats','ticketclose','ticketclaim','ticketadd','ticketremove','ticketrename','tickettranscript','role']);

function isOwner(userId, guild) { return userId === CONFIG.botOwnerId || (guild && guild.ownerId === userId); }
function isAdmin(member) { return member?.permissions?.has(PermissionsBitField.Flags.Administrator); }
async function isModerator(member, guild) {
  if (isAdmin(member) || isOwner(member.id, guild)) return true;
  const cfg = await getGuildConfig(guild.id);
  return member.roles.cache.some(r => (cfg.moderator_roles || []).includes(r.id));
}
async function checkCommandPermission(interaction) {
  const name = interaction.commandName;
  const member = interaction.member;
  const guild = interaction.guild;

  // Owner-only commands (bot owner only, never guild owner for global bot cmds)
  if (OWNER_ONLY.has(name)) return interaction.user.id === CONFIG.botOwnerId;

  if (RESTRICTED.has(name)) return isOwner(interaction.user.id, guild) || isAdmin(member);
  if (MOD_COMMANDS.has(name)) return await isModerator(member, guild);
  return true;
}
function hierarchyOk(executor, target) {
  if (executor.id === target.id) return false;
  if (target.id === executor.guild.ownerId) return false;
  if (executor.guild.ownerId === executor.id) return true;
  return executor.roles.highest.position > target.roles.highest.position;
}

// ----------------------------------------------------------------------------
// PLACEHOLDERS
// ----------------------------------------------------------------------------
function applyPlaceholders(tpl, { member, guild, channel }) {
  if (!tpl) return '';
  return tpl
    .replace(/{user}/g, member ? `<@${member.id}>` : '')
    .replace(/{user\.name}/g, member?.user.username || '')
    .replace(/{user\.tag}/g, member?.user.tag || '')
    .replace(/{server}/g, guild?.name || '')
    .replace(/{membercount}/g, guild?.memberCount ?? '')
    .replace(/{createdat}/g, member ? `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>` : '')
    .replace(/{joinedat}/g, member ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : '')
    .replace(/{channel}/g, channel ? `<#${channel.id}>` : '');
}

// ----------------------------------------------------------------------------
// HELPERS
// ----------------------------------------------------------------------------
async function createCase(guildId, action, targetId, moderatorId, reason, duration = null) {
  const res = await q('INSERT INTO mod_cases (guild_id, action, target_id, moderator_id, reason, duration) VALUES ($1,$2,$3,$4,$5,$6) RETURNING case_id',
    [guildId, action, targetId, moderatorId, reason, duration]);
  return res.rows[0].case_id;
}
function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${sec}s`);
  return parts.join(' ');
}
function paginate(arr, size) {
  const pages = [];
  for (let i = 0; i < arr.length; i += size) pages.push(arr.slice(i, i + size));
  return pages.length ? pages : [[]];
}

// ============================================================================
// COMMANDS
// ============================================================================
const commands = new Map();
function reg(cmd) { commands.set(cmd.data.name, cmd); }

// ---------- SETUP ----------
reg({
  data: new SlashCommandBuilder().setName('setup').setDescription('Configure Pohlar for this server').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    await interaction.reply({ embeds: [await buildSetupEmbed(interaction.guild)], components: [setupMenu()], ...EPHEMERAL });
  }
});
async function buildSetupEmbed(guild) {
  const c = await getGuildConfig(guild.id);
  const f = (id) => id ? `<#${id}>` : 'Not set';
  return new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle('⚙️ Pohlar — Server Setup')
    .setDescription('Select a category below to configure it.')
    .addFields(
      { name: 'Mod Logs', value: f(c.log_mod_channel), inline: true },
      { name: 'Security Logs', value: f(c.log_security_channel), inline: true },
      { name: 'Ticket Logs', value: f(c.log_ticket_channel), inline: true },
      { name: 'Member Logs', value: f(c.log_member_channel), inline: true },
      { name: 'General Logs', value: f(c.log_general_channel), inline: true },
      { name: 'Welcome', value: f(c.welcome_channel), inline: true },
      { name: 'Farewell', value: f(c.farewell_channel), inline: true }
    );
}
function setupMenu() {
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('setup:category').setPlaceholder('Choose a setting to configure')
    .addOptions([
      { label: 'Logging Channels', value: 'logs' },
      { label: 'Welcome Channel', value: 'welcome' },
      { label: 'Farewell Channel', value: 'farewell' },
      { label: 'Ticket Category', value: 'ticket_category' },
      { label: 'Ticket Support Roles', value: 'ticket_roles' },
      { label: 'Verified Role', value: 'verified_role' },
      { label: 'Unverified Role', value: 'unverified_role' },
      { label: 'Auto Role(s)', value: 'autorole' },
      { label: 'Moderator Roles', value: 'mod_roles' },
      { label: 'Suggestion Channel', value: 'suggest_channel' }
    ]));
}

// ---------- PANELSETUP ----------
reg({
  data: new SlashCommandBuilder().setName('panelsetup').setDescription('Configure welcome, farewell, ticket, and verification panels').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const embed = E.info('Choose a panel type to configure. You can edit, preview, publish, or reset panels.').setTitle('🪧 Panel Setup');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('panel:welcome').setLabel('Welcome').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('panel:farewell').setLabel('Farewell').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('panel:ticket').setLabel('Tickets').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('panel:verify').setLabel('Verification').setStyle(ButtonStyle.Primary)
    );
    await interaction.reply({ embeds: [embed], components: [row], ...EPHEMERAL });
  }
});

// ---------- HONEYPOTSETUP ----------
reg({
  data: new SlashCommandBuilder().setName('honeypotsetup').setDescription('Configure honeypot protection').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addBooleanOption(o => o.setName('enabled').setDescription('Enable honeypot protection'))
    .addChannelOption(o => o.setName('channel').setDescription('Honeypot channel').addChannelTypes(ChannelType.GuildText))
    .addStringOption(o => o.setName('punishment').setDescription('Punishment').addChoices({ name: 'Ban', value: 'ban' }, { name: 'Kick', value: 'kick' }, { name: 'Timeout', value: 'timeout' }))
    .addRoleOption(o => o.setName('trusted_role').setDescription('Trusted role exemption')),
  async execute(interaction) {
    const sec = await getSecurity(interaction.guild.id);
    const hp = { ...(sec.honeypot || {}) };
    const enabled = interaction.options.getBoolean('enabled');
    const channel = interaction.options.getChannel('channel');
    const punishment = interaction.options.getString('punishment');
    const trustedRole = interaction.options.getRole('trusted_role');
    if (enabled !== null) hp.enabled = enabled;
    if (channel) hp.channels = Array.from(new Set([...(hp.channels || []), channel.id]));
    if (punishment) hp.punishment = punishment;
    if (trustedRole) hp.trustedRoles = Array.from(new Set([...(hp.trustedRoles || []), trustedRole.id]));
    await updateSecurity(interaction.guild.id, 'honeypot', hp);
    await interaction.reply({ embeds: [E.ok(`Honeypot updated.\nEnabled: ${hp.enabled}\nChannels: ${(hp.channels || []).map(c => `<#${c}>`).join(', ') || 'none'}\nPunishment: ${hp.punishment || 'ban'}`)], ...EPHEMERAL });
  }
});

// ---------- MODERATION ----------
reg({ data: new SlashCommandBuilder().setName('ban').setDescription('Ban a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('Reason'))
  .addIntegerOption(o => o.setName('delete_days').setDescription('Delete messages (days)').setMinValue(0).setMaxValue(7)),
  async execute(i) {
    const user = i.options.getUser('user', true); const reason = i.options.getString('reason') || 'No reason';
    const days = i.options.getInteger('delete_days') || 0;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (member && !hierarchyOk(i.member, member)) return i.reply({ embeds: [E.err('Cannot target member (hierarchy).')], ...EPHEMERAL });
    await i.guild.members.ban(user.id, { reason, deleteMessageSeconds: days * 86400 });
    const cid = await createCase(i.guild.id, 'ban', user.id, i.user.id, reason);
    await logMod(i.guild, 'ban', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Banned **${user.tag}**. Case #${cid}`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('kick').setDescription('Kick a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const user = i.options.getUser('user', true); const reason = i.options.getString('reason') || 'No reason';
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply({ embeds: [E.err('Member not found.')], ...EPHEMERAL });
    if (!hierarchyOk(i.member, member)) return i.reply({ embeds: [E.err('Cannot target member (hierarchy).')], ...EPHEMERAL });
    await member.kick(reason);
    const cid = await createCase(i.guild.id, 'kick', user.id, i.user.id, reason);
    await logMod(i.guild, 'kick', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Kicked **${user.tag}**. Case #${cid}`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addIntegerOption(o => o.setName('minutes').setDescription('Duration in minutes').setRequired(true).setMinValue(1).setMaxValue(40320))
  .addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const user = i.options.getUser('user', true); const mins = i.options.getInteger('minutes', true);
    const reason = i.options.getString('reason') || 'No reason';
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply({ embeds: [E.err('Member not found.')], ...EPHEMERAL });
    if (!hierarchyOk(i.member, member)) return i.reply({ embeds: [E.err('Cannot target member (hierarchy).')], ...EPHEMERAL });
    await member.timeout(mins * 60000, reason);
    const cid = await createCase(i.guild.id, 'timeout', user.id, i.user.id, reason, mins * 60000);
    await logMod(i.guild, 'timeout', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Timed out **${user.tag}** for ${mins}m. Case #${cid}`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('untimeout').setDescription('Remove a timeout')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const user = i.options.getUser('user', true); const reason = i.options.getString('reason') || 'No reason';
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply({ embeds: [E.err('Member not found.')], ...EPHEMERAL });
    await member.timeout(null, reason);
    const cid = await createCase(i.guild.id, 'untimeout', user.id, i.user.id, reason);
    await logMod(i.guild, 'untimeout', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Removed timeout from **${user.tag}**. Case #${cid}`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('warn').setDescription('Warn a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
  async execute(i) {
    const user = i.options.getUser('user', true); const reason = i.options.getString('reason', true);
    const res = await q('INSERT INTO warnings (guild_id, user_id, moderator_id, reason) VALUES ($1,$2,$3,$4) RETURNING id', [i.guild.id, user.id, i.user.id, reason]);
    const cid = await createCase(i.guild.id, 'warn', user.id, i.user.id, reason);
    await logMod(i.guild, 'warn', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Warned **${user.tag}** (warning #${res.rows[0].id}). Case #${cid}`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('warnings').setDescription('List warnings for a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)),
  async execute(i) {
    const user = i.options.getUser('user', true);
    const res = await q('SELECT * FROM warnings WHERE guild_id=$1 AND user_id=$2 ORDER BY created_at DESC', [i.guild.id, user.id]);
    if (!res.rows.length) return i.reply({ embeds: [E.info(`**${user.tag}** has no warnings.`)], ...EPHEMERAL });
    const lines = res.rows.map((r, idx) => `${idx + 1}. <t:${Math.floor(new Date(r.created_at).getTime() / 1000)}:R> by <@${r.moderator_id}> — ${r.reason}`).join('\n');
    await i.reply({ embeds: [E.info(lines.slice(0, 4000)).setTitle(`Warnings for ${user.tag}`)], ...EPHEMERAL });
  }
});
reg({ data: new SlashCommandBuilder().setName('clearwarnings').setDescription('Clear all warnings for a member')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)),
  async execute(i) {
    const user = i.options.getUser('user', true);
    await q('DELETE FROM warnings WHERE guild_id=$1 AND user_id=$2', [i.guild.id, user.id]);
    await i.reply({ embeds: [E.ok(`Cleared warnings for **${user.tag}**.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('purge').setDescription('Delete messages')
  .addIntegerOption(o => o.setName('amount').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100))
  .addUserOption(o => o.setName('user').setDescription('Only from user')),
  async execute(i) {
    const amount = i.options.getInteger('amount', true); const user = i.options.getUser('user');
    await i.deferReply({ ...EPHEMERAL });
    let msgs = await i.channel.messages.fetch({ limit: amount });
    if (user) msgs = msgs.filter(m => m.author.id === user.id);
    const del = await i.channel.bulkDelete(msgs, true);
    await i.editReply({ embeds: [E.ok(`Deleted ${del.size} message(s).`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('slowmode').setDescription('Set channel slowmode')
  .addIntegerOption(o => o.setName('seconds').setDescription('0-21600').setRequired(true).setMinValue(0).setMaxValue(21600)),
  async execute(i) {
    const s = i.options.getInteger('seconds', true);
    await i.channel.setRateLimitPerUser(s);
    await i.reply({ embeds: [E.ok(`Slowmode set to ${s}s.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('lock').setDescription('Lock a channel')
  .addChannelOption(o => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText)),
  async execute(i) {
    const ch = i.options.getChannel('channel') || i.channel;
    await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false });
    await i.reply({ embeds: [E.ok(`Locked ${ch}.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('unlock').setDescription('Unlock a channel')
  .addChannelOption(o => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText)),
  async execute(i) {
    const ch = i.options.getChannel('channel') || i.channel;
    await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null });
    await i.reply({ embeds: [E.ok(`Unlocked ${ch}.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('lockall').setDescription('Lock all text channels').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(i) {
    await i.deferReply({ ...EPHEMERAL });
    let n = 0;
    for (const [, ch] of i.guild.channels.cache) {
      if (ch.isTextBased() && ch.permissionOverwrites) {
        try { await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }); n++; } catch {}
      }
    }
    await i.editReply({ embeds: [E.ok(`Locked ${n} channel(s).`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('unlockall').setDescription('Unlock all text channels').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(i) {
    await i.deferReply({ ...EPHEMERAL });
    let n = 0;
    for (const [, ch] of i.guild.channels.cache) {
      if (ch.isTextBased() && ch.permissionOverwrites) {
        try { await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }); n++; } catch {}
      }
    }
    await i.editReply({ embeds: [E.ok(`Unlocked ${n} channel(s).`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('nickname').setDescription('Change a nickname')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('nickname').setDescription('New nickname (leave blank to clear)')),
  async execute(i) {
    const user = i.options.getUser('user', true); const nick = i.options.getString('nickname') || null;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply({ embeds: [E.err('Member not found.')], ...EPHEMERAL });
    if (!hierarchyOk(i.member, member)) return i.reply({ embeds: [E.err('Hierarchy violation.')], ...EPHEMERAL });
    await member.setNickname(nick);
    const cid = await createCase(i.guild.id, 'nickname', user.id, i.user.id, `nickname=${nick}`);
    await logMod(i.guild, 'nickname', user, i.user, `→ ${nick}`, cid);
    await i.reply({ embeds: [E.ok(`Nickname updated for **${user.tag}**.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('cases').setDescription('List recent moderation cases')
  .addUserOption(o => o.setName('user').setDescription('Filter by user')),
  async execute(i) {
    const user = i.options.getUser('user');
    const res = user
      ? await q('SELECT * FROM mod_cases WHERE guild_id=$1 AND target_id=$2 ORDER BY case_id DESC LIMIT 15', [i.guild.id, user.id])
      : await q('SELECT * FROM mod_cases WHERE guild_id=$1 ORDER BY case_id DESC LIMIT 15', [i.guild.id]);
    if (!res.rows.length) return i.reply({ embeds: [E.info('No cases found.')], ...EPHEMERAL });
    const lines = res.rows.map(r => `#${r.case_id} • ${r.action} • <@${r.target_id}> by <@${r.moderator_id}> — ${r.reason || 'n/a'}`).join('\n');
    await i.reply({ embeds: [E.info(lines).setTitle('Moderation Cases')], ...EPHEMERAL });
  }
});
reg({ data: new SlashCommandBuilder().setName('softban').setDescription('Ban and immediately unban (delete messages)')
  .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const user = i.options.getUser('user', true); const reason = i.options.getString('reason') || 'Softban';
    await i.guild.members.ban(user.id, { reason, deleteMessageSeconds: 604800 });
    await i.guild.members.unban(user.id, reason);
    const cid = await createCase(i.guild.id, 'softban', user.id, i.user.id, reason);
    await logMod(i.guild, 'softban', user, i.user, reason, cid);
    await i.reply({ embeds: [E.ok(`Softbanned **${user.tag}**. Case #${cid}`)] });
  }
});

// ---------- INFO ----------
reg({ data: new SlashCommandBuilder().setName('userinfo').setDescription('Show user info').addUserOption(o => o.setName('user').setDescription('Member')),
  async execute(i) {
    const user = i.options.getUser('user') || i.user;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const e = new EmbedBuilder().setColor(CONFIG.colors.info).setTitle(user.tag)
      .setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: 'ID', value: user.id },
        { name: 'Created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>` },
        { name: 'Joined', value: member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : 'N/A' }
      );
    if (member) e.addFields({ name: 'Roles', value: member.roles.cache.filter(r => r.id !== i.guild.id).map(r => `<@&${r.id}>`).join(' ') || 'None' });
    await i.reply({ embeds: [e] });
  }
});
reg({ data: new SlashCommandBuilder().setName('serverinfo').setDescription('Show server info'),
  async execute(i) {
    const g = i.guild;
    const e = new EmbedBuilder().setColor(CONFIG.colors.info).setTitle(g.name)
      .setThumbnail(g.iconURL())
      .addFields(
        { name: 'ID', value: g.id, inline: true },
        { name: 'Owner', value: `<@${g.ownerId}>`, inline: true },
        { name: 'Members', value: `${g.memberCount}`, inline: true },
        { name: 'Channels', value: `${g.channels.cache.size}`, inline: true },
        { name: 'Roles', value: `${g.roles.cache.size}`, inline: true },
        { name: 'Created', value: `<t:${Math.floor(g.createdTimestamp / 1000)}:R>`, inline: true }
      );
    await i.reply({ embeds: [e] });
  }
});
reg({ data: new SlashCommandBuilder().setName('channelinfo').setDescription('Show channel info').addChannelOption(o => o.setName('channel').setDescription('Channel')),
  async execute(i) {
    const ch = i.options.getChannel('channel') || i.channel;
    const e = new EmbedBuilder().setColor(CONFIG.colors.info).setTitle(`#${ch.name}`)
      .addFields(
        { name: 'ID', value: ch.id, inline: true },
        { name: 'Type', value: `${ch.type}`, inline: true },
        { name: 'Created', value: `<t:${Math.floor(ch.createdTimestamp / 1000)}:R>`, inline: true }
      );
    await i.reply({ embeds: [e] });
  }
});
reg({ data: new SlashCommandBuilder().setName('roleinfo').setDescription('Show role info').addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)),
  async execute(i) {
    const r = i.options.getRole('role', true);
    const e = new EmbedBuilder().setColor(r.color || CONFIG.colors.info).setTitle(r.name)
      .addFields(
        { name: 'ID', value: r.id, inline: true },
        { name: 'Color', value: `#${r.color.toString(16).padStart(6, '0')}`, inline: true },
        { name: 'Hoisted', value: `${r.hoist}`, inline: true },
        { name: 'Members', value: `${r.members.size}`, inline: true }
      );
    await i.reply({ embeds: [e] });
  }
});
reg({ data: new SlashCommandBuilder().setName('modstats').setDescription('Show moderator stats').addUserOption(o => o.setName('user').setDescription('Moderator')),
  async execute(i) {
    const user = i.options.getUser('user') || i.user;
    const res = await q('SELECT action, COUNT(*)::int AS n FROM mod_cases WHERE guild_id=$1 AND moderator_id=$2 GROUP BY action ORDER BY n DESC', [i.guild.id, user.id]);
    if (!res.rows.length) return i.reply({ embeds: [E.info(`No moderation actions by **${user.tag}**.`)], ...EPHEMERAL });
    const total = res.rows.reduce((a, b) => a + b.n, 0);
    const lines = res.rows.map(r => `**${r.action}**: ${r.n}`).join('\n');
    await i.reply({ embeds: [E.info(lines).setTitle(`Mod Stats — ${user.tag} (${total} total)`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('modlogs').setDescription('View recent mod logs').addUserOption(o => o.setName('user').setDescription('Filter by target')),
  async execute(i) {
    const user = i.options.getUser('user');
    const res = user
      ? await q('SELECT * FROM mod_cases WHERE guild_id=$1 AND target_id=$2 ORDER BY case_id DESC LIMIT 20', [i.guild.id, user.id])
      : await q('SELECT * FROM mod_cases WHERE guild_id=$1 ORDER BY case_id DESC LIMIT 20', [i.guild.id]);
    if (!res.rows.length) return i.reply({ embeds: [E.info('No logs.')], ...EPHEMERAL });
    const lines = res.rows.map(r => `#${r.case_id} • ${r.action} • <@${r.target_id}> — ${r.reason || 'n/a'}`).join('\n');
    await i.reply({ embeds: [E.info(lines).setTitle('Mod Logs')], ...EPHEMERAL });
  }
});

// ---------- TICKET COMMANDS ----------
async function ticketFromChannel(guildId, channelId) {
  const res = await q("SELECT * FROM tickets WHERE guild_id=$1 AND channel_id=$2 AND status='open' LIMIT 1", [guildId, channelId]);
  return res.rows[0];
}
reg({ data: new SlashCommandBuilder().setName('ticketclose').setDescription('Close the current ticket').addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('This is not an open ticket.')], ...EPHEMERAL });
    await i.deferReply();
    const msgs = await i.channel.messages.fetch({ limit: 100 });
    const lines = msgs.map(m => `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.content}`).reverse().join('\n');
    const transcript = new EmbedBuilder().setColor(CONFIG.colors.info).setTitle(`Ticket #${t.id} Transcript`).setDescription(lines.slice(0, 4000) || 'Empty');
    await logTo(i.guild, 'ticket', transcript);
    await q("UPDATE tickets SET status='closed', closed_at=NOW() WHERE id=$1", [t.id]);
    await i.editReply({ embeds: [E.ok(`Ticket #${t.id} closed.`)] });
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  }
});
reg({ data: new SlashCommandBuilder().setName('ticketclaim').setDescription('Claim the current ticket'),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('Not an open ticket.')], ...EPHEMERAL });
    await q('UPDATE tickets SET claimed_by=$1 WHERE id=$2', [i.user.id, t.id]);
    await i.reply({ embeds: [E.ok(`Ticket claimed by <@${i.user.id}>.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('ticketadd').setDescription('Add a member to ticket').addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('Not a ticket.')], ...EPHEMERAL });
    const u = i.options.getUser('user', true);
    await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true });
    await i.reply({ embeds: [E.ok(`Added <@${u.id}> to ticket.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('ticketremove').setDescription('Remove a member from ticket').addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('Not a ticket.')], ...EPHEMERAL });
    const u = i.options.getUser('user', true);
    await i.channel.permissionOverwrites.delete(u.id);
    await i.reply({ embeds: [E.ok(`Removed <@${u.id}>.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('ticketrename').setDescription('Rename ticket channel').addStringOption(o => o.setName('name').setDescription('New name').setRequired(true)),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('Not a ticket.')], ...EPHEMERAL });
    const name = i.options.getString('name', true).replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    await i.channel.setName(`ticket-${name}`);
    await i.reply({ embeds: [E.ok(`Renamed to ticket-${name}.`)] });
  }
});
reg({ data: new SlashCommandBuilder().setName('tickettranscript').setDescription('Generate a transcript of this ticket'),
  async execute(i) {
    const t = await ticketFromChannel(i.guild.id, i.channel.id);
    if (!t) return i.reply({ embeds: [E.err('Not a ticket.')], ...EPHEMERAL });
    await i.deferReply({ ...EPHEMERAL });
    const msgs = await i.channel.messages.fetch({ limit: 100 });
    const lines = msgs.map(m => `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.content}`).reverse().join('\n') || 'Empty';
    await i.editReply({ embeds: [E.info(lines.slice(0, 4000)).setTitle(`Transcript #${t.id}`)] });
  }
});

// ---------- PROTECTION COMMANDS ----------
function buildProtectionCmd(name, key, desc) {
  return { data: new SlashCommandBuilder().setName(name).setDescription(desc).setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addBooleanOption(o => o.setName('enabled').setDescription('Enable/disable'))
      .addIntegerOption(o => o.setName('threshold').setDescription('Threshold'))
      .addIntegerOption(o => o.setName('window').setDescription('Window ms'))
      .addBooleanOption(o => o.setName('auto_lockdown').setDescription('Auto lockdown (antiraid only)')),
    async execute(i) {
      const sec = await getSecurity(i.guild.id);
      const cur = sec[key] || {};
      const enabled = i.options.getBoolean('enabled');
      const threshold = i.options.getInteger('threshold');
      const windowMs = i.options.getInteger('window');
      const autoLockdown = i.options.getBoolean('auto_lockdown');
      if (enabled !== null) cur.enabled = enabled;
      if (threshold !== null) cur.threshold = threshold;
      if (windowMs !== null) cur.window = windowMs;
      if (autoLockdown !== null) cur.autoLockdown = autoLockdown;
      await updateSecurity(i.guild.id, key, cur);
      await i.reply({ embeds: [E.ok(`Updated **${name}**: ${JSON.stringify(cur)}`)], ...EPHEMERAL });
    }
  };
}
reg(buildProtectionCmd('antispam', 'antispam', 'Configure anti-spam'));
reg(buildProtectionCmd('antiraid', 'antiraid', 'Configure anti-raid'));
reg(buildProtectionCmd('antinuke', 'antinuke', 'Configure anti-nuke'));
reg(buildProtectionCmd('automod', 'automod', 'Configure automod'));
reg({ data: new SlashCommandBuilder().setName('lockdown').setDescription('Activate server lockdown').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(i) {
    await i.deferReply({ ...EPHEMERAL });
    for (const [, ch] of i.guild.channels.cache) if (ch.isTextBased() && ch.permissionOverwrites) {
      try { await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }); } catch {}
    }
    await logSecurity(i.guild, 'Lockdown activated', `By ${i.user.tag}`);
    await i.editReply({ embeds: [E.ok('Server lockdown active.')] });
  }
});
reg({ data: new SlashCommandBuilder().setName('unlockdown').setDescription('Lift server lockdown').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(i) {
    await i.deferReply({ ...EPHEMERAL });
    for (const [, ch] of i.guild.channels.cache) if (ch.isTextBased() && ch.permissionOverwrites) {
      try { await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }); } catch {}
    }
    await logSecurity(i.guild, 'Lockdown lifted', `By ${i.user.tag}`);
    await i.editReply({ embeds: [E.ok('Lockdown lifted.')] });
  }
});

// ---------- ROLE MANAGEMENT ----------
reg({ data: new SlashCommandBuilder().setName('role').setDescription('Add or remove a role from a member')
  .addSubcommand(s => s.setName('add').setDescription('Add role')
    .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
    .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)))
  .addSubcommand(s => s.setName('remove').setDescription('Remove role')
    .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
    .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    const user = i.options.getUser('user', true);
    const role = i.options.getRole('role', true);
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply({ embeds: [E.err('Member not found.')], ...EPHEMERAL });
    if (role.position >= i.member.roles.highest.position) return i.reply({ embeds: [E.err('Role too high.')], ...EPHEMERAL });
    if (sub === 'add') await member.roles.add(role);
    else await member.roles.remove(role);
    await i.reply({ embeds: [E.ok(`${sub === 'add' ? 'Added' : 'Removed'} ${role.name} ${sub === 'add' ? 'to' : 'from'} ${user.tag}.`)] });
  }
});

// ---------- SAY ----------
reg({ data: new SlashCommandBuilder().setName('say').setDescription('Send a message as Pohlar').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addChannelOption(o => o.setName('channel').setDescription('Channel').setRequired(true).addChannelTypes(ChannelType.GuildText))
  .addStringOption(o => o.setName('message').setDescription('Message').setRequired(true)),
  async execute(i) {
    const ch = i.options.getChannel('channel', true);
    const msg = i.options.getString('message', true);
    try {
      const sent = await ch.send({ content: msg, allowedMentions: { parse: ['users', 'roles'] } });
      await i.reply({ embeds: [E.ok(`Message sent to ${ch}. [Jump](${sent.url})`)], ...EPHEMERAL });
    } catch (e) {
      await i.reply({ embeds: [E.err(`Failed: ${e.message}`)], ...EPHEMERAL });
    }
  }
});

// ---------- EMBED ----------
reg({ data: new SlashCommandBuilder().setName('embed').setDescription('Create and send a custom embed')
  .addChannelOption(o => o.setName('channel').setDescription('Destination').setRequired(true).addChannelTypes(ChannelType.GuildText))
  .addStringOption(o => o.setName('title').setDescription('Title').setRequired(true))
  .addStringOption(o => o.setName('description').setDescription('Description').setRequired(true))
  .addStringOption(o => o.setName('color').setDescription('Hex color e.g. #5865f2'))
  .addStringOption(o => o.setName('footer').setDescription('Footer'))
  .addStringOption(o => o.setName('thumbnail').setDescription('Thumbnail URL'))
  .addStringOption(o => o.setName('image').setDescription('Image URL'))
  .addBooleanOption(o => o.setName('preview').setDescription('Preview only (default false)')),
  async execute(i) {
    const channel = i.options.getChannel('channel', true);
    const title = i.options.getString('title', true);
    const description = i.options.getString('description', true);
    const colorStr = i.options.getString('color');
    const footer = i.options.getString('footer');
    const thumbnail = i.options.getString('thumbnail');
    const image = i.options.getString('image');
    const preview = i.options.getBoolean('preview') || false;
    let color = CONFIG.colors.primary;
    if (colorStr) { const m = colorStr.match(/^#?([0-9a-f]{6})$/i); if (m) color = parseInt(m[1], 16); }
    if (title.length > 256 || description.length > 4096) return i.reply({ embeds: [E.err('Embed exceeds limits (title 256, description 4096).')], ...EPHEMERAL });
    const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setTimestamp();
    if (footer) embed.setFooter({ text: footer.slice(0, 2048) });
    if (thumbnail) try { embed.setThumbnail(thumbnail); } catch {}
    if (image) try { embed.setImage(image); } catch {}
    if (preview) {
      return i.reply({ embeds: [embed], content: '**Preview** (use `preview:false` to send):', ...EPHEMERAL });
    }
    try {
      await channel.send({ embeds: [embed] });
      await i.reply({ embeds: [E.ok(`Embed sent to ${channel}.`)], ...EPHEMERAL });
    } catch (e) { await i.reply({ embeds: [E.err(`Failed: ${e.message}`)], ...EPHEMERAL }); }
  }
});

// ---------- POLL ----------
reg({ data: new SlashCommandBuilder().setName('poll').setDescription('Create an interactive poll')
  .addStringOption(o => o.setName('question').setDescription('Question').setRequired(true))
  .addStringOption(o => o.setName('option1').setDescription('Option 1').setRequired(true))
  .addStringOption(o => o.setName('option2').setDescription('Option 2').setRequired(true))
  .addStringOption(o => o.setName('option3').setDescription('Option 3'))
  .addStringOption(o => o.setName('option4').setDescription('Option 4'))
  .addStringOption(o => o.setName('option5').setDescription('Option 5')),
  async execute(i) {
    const question = i.options.getString('question', true);
    const opts = [1, 2, 3, 4, 5].map(n => i.options.getString(`option${n}`)).filter(Boolean);
    if (opts.length < 2) return i.reply({ embeds: [E.err('Need at least 2 options.')], ...EPHEMERAL });
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`📊 ${question}`)
      .setDescription(opts.map((o, idx) => `**${idx + 1}.** ${o} — \`0 votes\``).join('\n'))
      .setFooter({ text: 'Poll by ' + i.user.tag });
    const row = new ActionRowBuilder().addComponents(
      opts.map((label, idx) => new ButtonBuilder().setCustomId(`poll:vote:${idx}`).setLabel(`${idx + 1}`).setStyle(ButtonStyle.Secondary)).slice(0, 5)
    );
    const closeRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('poll:close').setLabel('Close Poll').setStyle(ButtonStyle.Danger));
    const msg = await i.channel.send({ embeds: [embed], components: [row, closeRow] });
    await q('INSERT INTO polls (message_id, guild_id, channel_id, question, options, votes, creator_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [msg.id, i.guild.id, i.channel.id, question, JSON.stringify(opts), JSON.stringify({}), i.user.id]);
    await i.reply({ embeds: [E.ok(`Poll created: ${msg.url}`)], ...EPHEMERAL });
  }
});

// ---------- SUGGEST ----------
reg({ data: new SlashCommandBuilder().setName('suggest').setDescription('Submit a suggestion')
  .addStringOption(o => o.setName('suggestion').setDescription('Your suggestion').setRequired(true)),
  async execute(i) {
    const cfg = await getGuildConfig(i.guild.id);
    if (!cfg.suggestion_channel) return i.reply({ embeds: [E.err('Suggestion channel not configured. Ask an admin to use `/setup`.')], ...EPHEMERAL });
    const channel = i.guild.channels.cache.get(cfg.suggestion_channel);
    if (!channel?.isTextBased()) return i.reply({ embeds: [E.err('Suggestion channel invalid.')], ...EPHEMERAL });
    const content = i.options.getString('suggestion', true);
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle('💡 Suggestion')
      .setDescription(content).setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
      .addFields({ name: 'Status', value: '⏳ Pending' }).setTimestamp();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('sugg:approve').setLabel('Approve').setStyle(ButtonStyle.Success).setEmoji('✅'),
      new ButtonBuilder().setCustomId('sugg:deny').setLabel('Deny').setStyle(ButtonStyle.Danger).setEmoji('❌'),
      new ButtonBuilder().setCustomId('sugg:review').setLabel('Review').setStyle(ButtonStyle.Secondary).setEmoji('🔍')
    );
    const msg = await channel.send({ embeds: [embed], components: [row] });
    await q('INSERT INTO suggestions (guild_id, message_id, author_id, content) VALUES ($1,$2,$3,$4)', [i.guild.id, msg.id, i.user.id, content]);
    await i.reply({ embeds: [E.ok(`Suggestion submitted: ${msg.url}`)], ...EPHEMERAL });
  }
});

// ---------- AFK ----------
reg({ data: new SlashCommandBuilder().setName('afk').setDescription('Set AFK status')
  .addStringOption(o => o.setName('reason').setDescription('Reason')),
  async execute(i) {
    const reason = i.options.getString('reason') || 'AFK';
    await q(`INSERT INTO afk (guild_id, user_id, reason) VALUES ($1,$2,$3)
      ON CONFLICT (guild_id, user_id) DO UPDATE SET reason=$3, created_at=NOW()`, [i.guild.id, i.user.id, reason]);
    await i.reply({ embeds: [E.ok(`You are now AFK: ${reason}`)], ...EPHEMERAL });
  }
});

// ---------- REMIND ----------
reg({ data: new SlashCommandBuilder().setName('remind').setDescription('Manage reminders')
  .addSubcommand(s => s.setName('set').setDescription('Create reminder')
    .addStringOption(o => o.setName('time').setDescription('e.g. 10m, 2h, 1d').setRequired(true))
    .addStringOption(o => o.setName('text').setDescription('Reminder text').setRequired(true)))
  .addSubcommand(s => s.setName('list').setDescription('List your reminders'))
  .addSubcommand(s => s.setName('cancel').setDescription('Cancel a reminder')
    .addIntegerOption(o => o.setName('id').setDescription('Reminder ID').setRequired(true))),
  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'set') {
      const time = i.options.getString('time', true);
      const text = i.options.getString('text', true);
      const ms = parseDuration(time);
      if (!ms || ms < 5000) return i.reply({ embeds: [E.err('Invalid duration (min 5s). Use e.g. 10m, 2h, 1d.')], ...EPHEMERAL });
      const due = new Date(Date.now() + ms);
      const res = await q('INSERT INTO reminders (guild_id, channel_id, user_id, content, due_at) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [i.guild.id, i.channel.id, i.user.id, text, due]);
      await i.reply({ embeds: [E.ok(`Reminder #${res.rows[0].id} set for <t:${Math.floor(due.getTime() / 1000)}:R>.`)], ...EPHEMERAL });
    } else if (sub === 'list') {
      const res = await q('SELECT * FROM reminders WHERE guild_id=$1 AND user_id=$2 ORDER BY due_at', [i.guild.id, i.user.id]);
      if (!res.rows.length) return i.reply({ embeds: [E.info('No reminders.')], ...EPHEMERAL });
      const lines = res.rows.map(r => `#${r.id} — <t:${Math.floor(new Date(r.due_at).getTime() / 1000)}:R> — ${r.content}`).join('\n');
      await i.reply({ embeds: [E.info(lines).setTitle('Your Reminders')], ...EPHEMERAL });
    } else if (sub === 'cancel') {
      const id = i.options.getInteger('id', true);
      const res = await q('DELETE FROM reminders WHERE id=$1 AND user_id=$2 AND guild_id=$3', [id, i.user.id, i.guild.id]);
      await i.reply({ embeds: [res.rowCount ? E.ok(`Reminder #${id} cancelled.`) : E.err('Not found.')], ...EPHEMERAL });
    }
  }
});
function parseDuration(s) {
  const m = s.match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[unit];
  return n * mult;
}

// ============================================================================
// BOT MANAGEMENT UPDATE COMMANDS
// ============================================================================

// ---------- UPTIME ----------
reg({ data: new SlashCommandBuilder().setName('uptime').setDescription('Show Pohlar uptime and health'),
  async execute(i) {
    const ws = i.client.ws.ping;
    const t0 = Date.now();
    await q('SELECT 1');
    const apiPing = Date.now() - t0;
    const uptime = Date.now() - BOOT_TIME;
    const totalUsers = i.client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0);
    const e = new EmbedBuilder().setColor(CONFIG.colors.primary)
      .setTitle('🕒 Pohlar Status')
      .setThumbnail(i.client.user.displayAvatarURL())
      .addFields(
        { name: 'Bot Name', value: i.client.user.username, inline: true },
        { name: 'Bot ID', value: i.client.user.id, inline: true },
        { name: 'Status', value: i.client.user.presence?.status || 'online', inline: true },
        { name: 'Uptime', value: fmtDuration(uptime), inline: true },
        { name: 'WebSocket Ping', value: `${ws}ms`, inline: true },
        { name: 'API Ping', value: `${apiPing}ms`, inline: true },
        { name: 'Servers', value: `${i.client.guilds.cache.size}`, inline: true },
        { name: 'Users', value: `${totalUsers}`, inline: true }
      )
      .setTimestamp();
    await i.reply({ embeds: [e] });
  }
});

// ---------- BOTINFO ----------
reg({ data: new SlashCommandBuilder().setName('botinfo').setDescription('Show Pohlar information'),
  async execute(i) {
    const uptime = Date.now() - BOOT_TIME;
    const totalUsers = i.client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0);
    const e = new EmbedBuilder().setColor(CONFIG.colors.primary)
      .setTitle('🤖 Pohlar Info')
      .setThumbnail(i.client.user.displayAvatarURL())
      .addFields(
        { name: 'Bot Name', value: i.client.user.username, inline: true },
        { name: 'Bot ID', value: i.client.user.id, inline: true },
        { name: 'Created', value: `<t:${Math.floor(i.client.user.createdTimestamp / 1000)}:R>`, inline: true },
        { name: 'discord.js', value: require('discord.js').version, inline: true },
        { name: 'Node.js', value: process.version, inline: true },
        { name: 'Servers', value: `${i.client.guilds.cache.size}`, inline: true },
        { name: 'Users', value: `${totalUsers}`, inline: true },
        { name: 'Uptime', value: fmtDuration(uptime), inline: true },
        { name: 'Status', value: i.client.user.presence?.status || 'online', inline: true }
      ).setTimestamp();
    await i.reply({ embeds: [e] });
  }
});

// ---------- LEAVE (owner-only) ----------
reg({ data: new SlashCommandBuilder().setName('leave').setDescription('Make Pohlar leave a server (owner only)')
  .addStringOption(o => o.setName('server_id').setDescription('Server ID').setRequired(true)),
  async execute(i) {
    if (i.user.id !== CONFIG.botOwnerId) return i.reply({ embeds: [E.err('Owner only.')], ...EPHEMERAL });
    const gid = i.options.getString('server_id', true);
    const guild = i.client.guilds.cache.get(gid);
    if (!guild) return i.reply({ embeds: [E.err('Bot is not in that server.')], ...EPHEMERAL });
    const embed = new EmbedBuilder().setColor(CONFIG.colors.warning).setTitle('⚠️ Confirm Leave')
      .setDescription(`Are you sure you want Pohlar to leave **${guild.name}** (\`${guild.id}\`)?`)
      .addFields({ name: 'Members', value: `${guild.memberCount}`, inline: true });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`leave:confirm:${guild.id}`).setLabel('Confirm Leave').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('leave:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    await i.reply({ embeds: [embed], components: [row], ...EPHEMERAL });
  }
});

// ---------- SERVERLIST (owner-only) ----------
reg({ data: new SlashCommandBuilder().setName('serverlist').setDescription('List all servers Pohlar is in (owner only)'),
  async execute(i) {
    if (i.user.id !== CONFIG.botOwnerId) return i.reply({ embeds: [E.err('Owner only.')], ...EPHEMERAL });
    const guilds = Array.from(i.client.guilds.cache.values());
    if (!guilds.length) return i.reply({ embeds: [E.info('No servers.')], ...EPHEMERAL });
    const pages = paginate(guilds, 8);
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`Servers (${guilds.length})`)
      .setDescription(pages[0].map(g =>
        `**${g.name}**\nID: \`${g.id}\` • Members: ${g.memberCount} • Owner: <@${g.ownerId}> • Created: <t:${Math.floor(g.createdTimestamp / 1000)}:D>`
      ).join('\n\n'))
      .setFooter({ text: `Page 1 / ${pages.length}` });
    const rows = [];
    if (pages.length > 1) {
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`srvlist:0`).setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(true),
        new ButtonBuilder().setCustomId(`srvlist:1`).setLabel('▶').setStyle(ButtonStyle.Secondary)
      ));
    }
    await i.reply({ embeds: [embed], components: rows, ...EPHEMERAL });
  }
});

// ---------- SETSTATUS ----------
reg({ data: new SlashCommandBuilder().setName('setstatus').setDescription('Change Pohlar presence (owner/admin only)')
  .addSubcommand(s => s.setName('set').setDescription('Set presence and activity')
    .addStringOption(o => o.setName('status').setDescription('Status').setRequired(true)
      .addChoices({ name: 'Online', value: 'online' }, { name: 'Idle', value: 'idle' }, { name: 'Do Not Disturb', value: 'dnd' }, { name: 'Invisible', value: 'invisible' }))
    .addStringOption(o => o.setName('activity_type').setDescription('Type').setRequired(false)
      .addChoices({ name: 'Playing', value: 'Playing' }, { name: 'Watching', value: 'Watching' }, { name: 'Listening', value: 'Listening' }, { name: 'Streaming', value: 'Streaming' }, { name: 'Competing', value: 'Competing' }))
    .addStringOption(o => o.setName('activity_text').setDescription('Custom text')))
  .addSubcommand(s => s.setName('clear').setDescription('Remove current activity'))
  .addSubcommand(s => s.setName('view').setDescription('View current presence')),
  async execute(i) {
    if (!(i.user.id === CONFIG.botOwnerId || isAdmin(i.member))) return i.reply({ embeds: [E.err('Not authorized.')], ...EPHEMERAL });
    const sub = i.options.getSubcommand();
    if (sub === 'view') {
      const res = await q('SELECT * FROM bot_presence WHERE id=1');
      const p = res.rows[0] || {};
      return i.reply({ embeds: [E.info(`Status: **${p.status || 'online'}**\nActivity: ${p.activity_type || '-'} ${p.activity_text || ''}`)], ...EPHEMERAL });
    }
    if (sub === 'clear') {
      await q(`INSERT INTO bot_presence (id, status, activity_type, activity_text) VALUES (1,'online',NULL,NULL)
        ON CONFLICT (id) DO UPDATE SET status='online', activity_type=NULL, activity_text=NULL, updated_at=NOW()`);
      i.client.user.setPresence({ status: 'online', activities: [] });
      return i.reply({ embeds: [E.ok('Activity cleared.')], ...EPHEMERAL });
    }
    const status = i.options.getString('status', true);
    const type = i.options.getString('activity_type');
    const text = i.options.getString('activity_text');
    await q(`INSERT INTO bot_presence (id, status, activity_type, activity_text) VALUES (1,$1,$2,$3)
      ON CONFLICT (id) DO UPDATE SET status=$1, activity_type=$2, activity_text=$3, updated_at=NOW()`,
      [status, type, text]);
    applyPresence(i.client, { status, activity_type: type, activity_text: text });
    return i.reply({ embeds: [E.ok(`Presence updated: **${status}** ${type || ''} ${text || ''}`)], ...EPHEMERAL });
  }
});
function applyPresence(client, p) {
  const acts = [];
  if (p.activity_type && p.activity_text) {
    const map = { Playing: ActivityType.Playing, Watching: ActivityType.Watching, Listening: ActivityType.Listening, Streaming: ActivityType.Streaming, Competing: ActivityType.Competing };
    acts.push({ name: p.activity_text, type: map[p.activity_type] ?? ActivityType.Playing });
  }
  client.user.setPresence({ status: p.status || 'online', activities: acts });
}

// ---------- ROLELIST ----------
reg({ data: new SlashCommandBuilder().setName('rolelist').setDescription('List all roles in this server'),
  async execute(i) {
    const roles = Array.from(i.guild.roles.cache.values()).sort((a, b) => b.position - a.position);
    const pages = paginate(roles, 10);
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`Roles (${roles.length})`)
      .setDescription(pages[0].map(r =>
        `<@&${r.id}> — ID: \`${r.id}\` • Color: \`#${r.color.toString(16).padStart(6, '0')}\` • Members: ${r.members.size} • Pos: ${r.position}`
      ).join('\n'))
      .setFooter({ text: `Page 1 / ${pages.length}` });
    await i.reply({ embeds: [embed], ...EPHEMERAL });
  }
});

// ---------- EMOJILIST ----------
reg({ data: new SlashCommandBuilder().setName('emojilist').setDescription('List all custom emojis in this server'),
  async execute(i) {
    const emojis = Array.from(i.guild.emojis.cache.values());
    if (!emojis.length) return i.reply({ embeds: [E.info('No custom emojis.')], ...EPHEMERAL });
    const pages = paginate(emojis, 15);
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`Emojis (${emojis.length})`)
      .setDescription(pages[0].map(e => `${e} \`${e.name}\` • ID: \`${e.id}\` • ${e.animated ? 'Animated' : 'Static'}`).join('\n'))
      .setFooter({ text: `Page 1 / ${pages.length}` });
    await i.reply({ embeds: [embed], ...EPHEMERAL });
  }
});

// ---------- BACKUPCONFIG ----------
reg({ data: new SlashCommandBuilder().setName('backupconfig').setDescription('Export this server\'s Pohlar configuration as JSON').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(i) {
    const cfg = await getGuildConfig(i.guild.id);
    const sec = await getSecurity(i.guild.id);
    const safeCfg = { ...cfg };
    const safeSec = { ...sec };
    // Never include sensitive values
    delete safeCfg.created_at;
    const payload = {
      exported_at: new Date().toISOString(),
      guild: { id: i.guild.id, name: i.guild.name },
      config: safeCfg,
      security: safeSec
    };
    const buf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
    const file = new AttachmentBuilder(buf, { name: `pohlar-config-${i.guild.id}.json` });
    await i.reply({ embeds: [E.ok('Configuration exported.')], files: [file], ...EPHEMERAL });
  }
});

// ---------- REPORTBUG ----------
reg({ data: new SlashCommandBuilder().setName('reportbug').setDescription('Report a bug to Pohlar developers')
  .addStringOption(o => o.setName('title').setDescription('Short title').setRequired(true))
  .addStringOption(o => o.setName('description').setDescription('Details').setRequired(true))
  .addAttachmentOption(o => o.setName('attachment').setDescription('Optional screenshot')),
  async execute(i) {
    const title = i.options.getString('title', true).slice(0, 200);
    const description = i.options.getString('description', true).slice(0, 4000);
    const attachment = i.options.getAttachment('attachment');
    const devRes = await q('SELECT * FROM dev_config WHERE id=1');
    const reportCh = devRes.rows[0]?.bug_report_channel;
    const res = await q(`INSERT INTO bug_reports (reporter_id, reporter_tag, guild_id, guild_name, title, description, attachment_url)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [i.user.id, i.user.tag, i.guild.id, i.guild.name, title, description, attachment?.url || null]);
    const reportId = res.rows[0].id;
    if (reportCh) {
      const ch = i.client.channels.cache.get(reportCh);
      if (ch?.isTextBased()) {
        const embed = new EmbedBuilder().setColor(CONFIG.colors.warning).setTitle(`🐞 Bug Report #${reportId}`)
          .addFields(
            { name: 'Title', value: title },
            { name: 'Description', value: description },
            { name: 'Reporter', value: `${i.user.tag} (${i.user.id})`, inline: true },
            { name: 'Server', value: `${i.guild.name} (${i.guild.id})`, inline: true },
            { name: 'Status', value: 'open', inline: true }
          ).setTimestamp();
        if (attachment?.url) embed.setImage(attachment.url);
        await ch.send({ embeds: [embed] }).catch(() => {});
      }
    }
    await i.reply({ embeds: [E.ok(`Bug report submitted. ID: **#${reportId}**`)], ...EPHEMERAL });
  }
});

// ---------- BUGS (owner-only, global) ----------
reg({ data: new SlashCommandBuilder().setName('bugs').setDescription('View and manage bug reports (owner only)')
  .addSubcommand(s => s.setName('list').setDescription('List bug reports')
    .addStringOption(o => o.setName('status').setDescription('Filter').setRequired(false)
      .addChoices({ name: 'Open', value: 'open' }, { name: 'Investigating', value: 'investigating' }, { name: 'Fixed', value: 'fixed' }, { name: 'Closed', value: 'closed' })))
  .addSubcommand(s => s.setName('view').setDescription('View a bug report by ID')
    .addIntegerOption(o => o.setName('id').setDescription('Report ID').setRequired(true)))
  .addSubcommand(s => s.setName('status').setDescription('Change report status')
    .addIntegerOption(o => o.setName('id').setDescription('Report ID').setRequired(true))
    .addStringOption(o => o.setName('status').setDescription('Status').setRequired(true)
      .addChoices({ name: 'Open', value: 'open' }, { name: 'Investigating', value: 'investigating' }, { name: 'Fixed', value: 'fixed' }, { name: 'Closed', value: 'closed' })))
  .addSubcommand(s => s.setName('note').setDescription('Add developer note')
    .addIntegerOption(o => o.setName('id').setDescription('Report ID').setRequired(true))
    .addStringOption(o => o.setName('note').setDescription('Note').setRequired(true))),
  async execute(i) {
    if (i.user.id !== CONFIG.botOwnerId) return i.reply({ embeds: [E.err('Owner only.')], ...EPHEMERAL });
    const sub = i.options.getSubcommand();
    if (sub === 'list') {
      const status = i.options.getString('status');
      const res = status
        ? await q('SELECT * FROM bug_reports WHERE status=$1 ORDER BY id DESC LIMIT 100', [status])
        : await q('SELECT * FROM bug_reports ORDER BY id DESC LIMIT 100');
      if (!res.rows.length) return i.reply({ embeds: [E.info('No bug reports.')], ...EPHEMERAL });
      const lines = res.rows.map(r => `#${r.id} [${r.status}] **${r.title}** — ${r.reporter_tag} @ ${r.guild_name}`).join('\n');
      return i.reply({ embeds: [E.info(lines).setTitle('Bug Reports')], ...EPHEMERAL });
    }
    if (sub === 'view') {
      const id = i.options.getInteger('id', true);
      const res = await q('SELECT * FROM bug_reports WHERE id=$1', [id]);
      const r = res.rows[0];
      if (!r) return i.reply({ embeds: [E.err('Not found.')], ...EPHEMERAL });
      const embed = new EmbedBuilder().setColor(CONFIG.colors.warning).setTitle(`🐞 Bug #${r.id} [${r.status}]`)
        .addFields(
          { name: 'Title', value: r.title },
          { name: 'Description', value: r.description },
          { name: 'Reporter', value: `${r.reporter_tag} (${r.reporter_id})`, inline: true },
          { name: 'Server', value: `${r.guild_name} (${r.guild_id})`, inline: true },
          { name: 'Submitted', value: `<t:${Math.floor(new Date(r.created_at).getTime() / 1000)}:f>`, inline: true },
          { name: 'Notes', value: r.dev_notes || 'None' }
        );
      if (r.attachment_url) embed.setImage(r.attachment_url);
      return i.reply({ embeds: [embed], ...EPHEMERAL });
    }
    if (sub === 'status') {
      const id = i.options.getInteger('id', true);
      const status = i.options.getString('status', true);
      const res = await q('UPDATE bug_reports SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING id', [status, id]);
      if (!res.rowCount) return i.reply({ embeds: [E.err('Not found.')], ...EPHEMERAL });
      return i.reply({ embeds: [E.ok(`Report #${id} marked as **${status}**.`)], ...EPHEMERAL });
    }
    if (sub === 'note') {
      const id = i.options.getInteger('id', true);
      const note = i.options.getString('note', true);
      const res = await q('UPDATE bug_reports SET dev_notes=$1, updated_at=NOW() WHERE id=$2 RETURNING id', [note, id]);
      if (!res.rowCount) return i.reply({ embeds: [E.err('Not found.')], ...EPHEMERAL });
      return i.reply({ embeds: [E.ok(`Note added to #${id}.`)], ...EPHEMERAL });
    }
  }
});

// ============================================================================
// SYSTEMS
// ============================================================================
async function sendWelcome(member) {
  const cfg = await getGuildConfig(member.guild.id);
  // Auto-role
  if (Array.isArray(cfg.autorole) && cfg.autorole.length) {
    for (const roleId of cfg.autorole) {
      const role = member.guild.roles.cache.get(roleId);
      if (role) await member.roles.add(role).catch(() => {});
    }
  }
  if (cfg.welcome_channel) {
    const ch = member.guild.channels.cache.get(cfg.welcome_channel);
    if (ch?.isTextBased()) {
      const w = cfg.welcome_config || {};
      const embed = new EmbedBuilder().setColor(w.color || CONFIG.colors.primary)
        .setTitle(applyPlaceholders(w.title || 'Welcome {user.name}!', { member, guild: member.guild }))
        .setDescription(applyPlaceholders(w.description || 'Welcome to {server}, {user}!', { member, guild: member.guild }))
        .setTimestamp();
      if (w.thumbnail) embed.setThumbnail(w.thumbnail);
      if (w.image) embed.setImage(w.image);
      let components = [];
      if (Array.isArray(w.buttons) && w.buttons.length) {
        const row = new ActionRowBuilder().addComponents(w.buttons.slice(0, 5).map((b, idx) =>
          new ButtonBuilder().setCustomId(`welcome_btn:${idx}`).setLabel(b.label || 'Link').setStyle(ButtonStyle.Link).setURL(b.url || 'https://discord.com')));
        components.push(row);
      }
      ch.send({ content: `<@${member.id}>`, embeds: [embed], components }).catch(() => {});
    }
  }
}

async function honeypotCheck(message) {
  if (!message.guild || message.author.bot) return;
  const sec = await getSecurity(message.guild.id);
  const hp = sec.honeypot || {};
  if (!hp.enabled) return;
  if (!Array.isArray(hp.channels) || !hp.channels.includes(message.channel.id)) return;
  const member = message.member;
  if (!member) return;
  if (hp.trustedRoles?.some(r => member.roles.cache.has(r))) return;
  if (isAdmin(member) || isOwner(member.id, message.guild)) return;
  const punishment = hp.punishment || 'ban';
  try { await message.delete().catch(() => {}); } catch {}
  try {
    if (punishment === 'ban') await message.guild.members.ban(member.id, { reason: 'Honeypot triggered' });
    else if (punishment === 'kick') await member.kick('Honeypot triggered');
    else if (punishment === 'timeout') await member.timeout(3600000, 'Honeypot triggered');
  } catch (e) { console.error('honeypot punishment:', e.message); }
  await q('INSERT INTO honeypot_incidents (guild_id, channel_id, user_id, action_taken) VALUES ($1,$2,$3,$4)',
    [message.guild.id, message.channel.id, member.id, punishment]);
  await logSecurity(message.guild, 'Honeypot Triggered', `<@${member.id}> in <#${message.channel.id}>. Action: ${punishment}`);
}

const spamTracker = new Map();
async function antispamCheck(message) {
  if (!message.guild || message.author.bot) return;
  const sec = await getSecurity(message.guild.id);
  const cfg = sec.antispam || {};
  if (!cfg.enabled) return;
  const member = message.member;
  if (!member) return;
  if ((cfg.exemptRoles || []).some(r => member.roles.cache.has(r))) return;
  if (isAdmin(member) || isOwner(member.id, message.guild)) return;
  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const threshold = cfg.threshold || 5;
  const windowMs = cfg.window || 5000;
  let arr = (spamTracker.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  spamTracker.set(key, arr);
  if (arr.length >= threshold) {
    spamTracker.delete(key);
    try { await member.timeout(cfg.timeout || 600000, 'Anti-spam triggered'); } catch {}
    await logSecurity(message.guild, 'Anti-spam', `<@${message.author.id}> exceeded threshold in <#${message.channel.id}>.`);
  }
}

const joinTracker = new Map();
async function antiraidCheck(member) {
  const sec = await getSecurity(member.guild.id);
  const cfg = sec.antiraid || {};
  if (!cfg.enabled) return;
  const gid = member.guild.id;
  const now = Date.now();
  const windowMs = cfg.window || 10000;
  let arr = (joinTracker.get(gid) || []).filter(t => now - t < windowMs);
  arr.push(now);
  joinTracker.set(gid, arr);
  if (arr.length >= (cfg.threshold || 10)) {
    joinTracker.delete(gid);
    await logSecurity(member.guild, 'Anti-raid Triggered', `Join threshold exceeded (${arr.length} joins in ${windowMs}ms).`);
    if (cfg.autoLockdown) {
      for (const [, ch] of member.guild.channels.cache) {
        if (ch.isTextBased() && ch.permissionOverwrites) {
          try { await ch.permissionOverwrites.edit(member.guild.roles.everyone, { SendMessages: false }); } catch {}
        }
      }
      await logSecurity(member.guild, 'Auto-lockdown', 'Lockdown triggered by anti-raid.');
    }
  }
}

const nukeTracker = { channelDeletes: new Map(), roleDeletes: new Map(), bans: new Map() };
async function antinukeCheck(guild, kind, actorId) {
  if (!guild) return;
  const sec = await getSecurity(guild.id);
  const cfg = sec.antinuke || {};
  if (!cfg.enabled) return;
  if ((cfg.trustedUsers || []).includes(actorId) || isOwner(actorId, guild)) return;
  const now = Date.now();
  const key = `${guild.id}:${actorId}`;
  const map = kind === 'channel' ? nukeTracker.channelDeletes : kind === 'role' ? nukeTracker.roleDeletes : nukeTracker.bans;
  const arr = (map.get(key) || []).filter(t => now - t < 15000);
  arr.push(now);
  map.set(key, arr);
  const threshold = kind === 'channel' ? (cfg.channelDeleteThreshold || 3) : (cfg.roleDeleteThreshold || 3);
  if (arr.length >= threshold) {
    map.delete(key);
    await logSecurity(guild, `Anti-nuke: excessive ${kind} deletes`, `<@${actorId}> deleted ${arr.length} ${kind}s recently.`);
    try {
      const member = await guild.members.fetch(actorId);
      if (member?.bannable) await member.ban({ reason: 'Anti-nuke containment' });
    } catch {}
  }
}

// Chatbot
const chatCooldowns = new Map();
const chatContext = new Map();
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
const RESPONSES = {
  greetings: ['yo', "yo, what's good?", 'hey hey', 'sup', "what's up?"],
  howAreYou: ["I'm good, what's going on?", "doing alright, you?", "pretty chill, hbu?"],
  compliments: ['appreciate it 😌', 'aw thanks', "you're not so bad yourself"],
  insults: ["damn, what'd I do? 😭", 'ouch. that hurt.', 'rough day?'],
  thanks: ["no problem", 'anytime', 'np'],
  bye: ['later', 'cya', 'peace'],
  jokes: [
    "why don't scientists trust atoms? they make up everything.",
    "I told my computer I needed a break — now it won't stop sending me KitKat ads.",
    "why did the scarecrow win an award? he was outstanding in his field.",
    "i'm reading a book on anti-gravity. it's impossible to put down."
  ],
  name: ["I'm Pohlar.", 'Pohlar — nice to meet you.'],
  unknown: ["not sure what you mean tbh", "you lost me there", 'hmm, say that again?', "can't help with that one"]
};
const KEYWORDS = [
  { match: /\b(hi|hey|hello|yo|sup|hiya|heya)\b/i, kind: 'greetings' },
  { match: /\b(how are you|how's it going|hows it going|how r u|what's up|whats up)\b/i, kind: 'howAreYou' },
  { match: /\b(thanks|thank you|ty|thx)\b/i, kind: 'thanks' },
  { match: /\b(bye|cya|later|goodnight|gn)\b/i, kind: 'bye' },
  { match: /\b(you('re| are) (cool|awesome|great|the best|nice|smart))\b/i, kind: 'compliments' },
  { match: /\b(you('re| are) (dumb|stupid|useless|trash|garbage|bad|the worst))\b/i, kind: 'insults' },
  { match: /\b(tell me a joke|got any jokes|say something funny)\b/i, kind: 'jokes' },
  { match: /\b(what('s| is) your name|who are you)\b/i, kind: 'name' }
];
function chatbotReply(text) {
  for (const k of KEYWORDS) if (k.match.test(text)) return { kind: k.kind, reply: pick(RESPONSES[k.kind]) };
  return { kind: 'unknown', reply: pick(RESPONSES.unknown) };
}
async function chatbotHandle(client, message) {
  if (!message.guild) return;
  if (message.author.bot) return;
  if (message.author.id === client.user.id) return;
  const mentioned = message.mentions.has(client.user);
  let replied = false;
  if (message.reference?.messageId) {
    const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (ref && ref.author.id === client.user.id) replied = true;
  }
  if (!mentioned && !replied) return;
  const key = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const cd = chatCooldowns.get(key) || 0;
  if (now - cd < 3000) return;
  chatCooldowns.set(key, now);
  const cleaned = message.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  if (!cleaned) return message.reply(pick(["yeah?", 'what do you need?', "I'm here"])).catch(() => {});
  const ctx = chatContext.get(key) || [];
  const lastKind = ctx[ctx.length - 1];
  let { kind, reply } = chatbotReply(cleaned);
  if (kind === lastKind && Math.random() < 0.7) {
    const alt = chatbotReply(cleaned + ' ');
    if (alt.kind !== kind) reply = alt.reply;
  }
  ctx.push(kind);
  if (ctx.length > 5) ctx.shift();
  chatContext.set(key, ctx);
  await message.reply(reply).catch(() => {});
}

// ============================================================================
// INTERACTION & UI WIRING
// ============================================================================
function registerUI(client) {
  // ---- Setup panel ----
  client.selects.set('setup', async (interaction, client, rest) => {
    const sub = rest[0];
    if (sub === 'category') {
      const value = interaction.values[0];
      if (value === 'logs') {
        const row = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder().setCustomId('setup:logtype').setPlaceholder('Select log type').addOptions([
            { label: 'Mod Logs', value: 'log_mod_channel' },
            { label: 'Security Logs', value: 'log_security_channel' },
            { label: 'Ticket Logs', value: 'log_ticket_channel' },
            { label: 'Member Logs', value: 'log_member_channel' },
            { label: 'General Logs', value: 'log_general_channel' }
          ]));
        return interaction.update({ embeds: [], content: 'Pick a log type:', components: [row] });
      }
      const chMap = { welcome: 'welcome_channel', farewell: 'farewell_channel', ticket_category: 'ticket_category', suggest_channel: 'suggestion_channel' };
      if (chMap[value]) {
        const row = new ActionRowBuilder().addComponents(
          new ChannelSelectMenuBuilder().setCustomId(`setup:setchannel:${chMap[value]}`).setPlaceholder('Pick channel').addChannelTypes(ChannelType.GuildText));
        return interaction.update({ embeds: [], content: 'Pick a channel:', components: [row] });
      }
      const roleMap = { ticket_roles: 'ticket_support_roles', verified_role: 'verified_role', unverified_role: 'unverified_role', mod_roles: 'moderator_roles', autorole: 'autorole' };
      if (roleMap[value]) {
        const row = new ActionRowBuilder().addComponents(
          new RoleSelectMenuBuilder().setCustomId(`setup:setrole:${roleMap[value]}`).setPlaceholder('Pick role(s)').setMinValues(1).setMaxValues(10));
        return interaction.update({ embeds: [], content: 'Pick role(s):', components: [row] });
      }
    } else if (sub === 'logtype') {
      const key = interaction.values[0];
      const row = new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder().setCustomId(`setup:setchannel:${key}`).setPlaceholder('Pick channel').addChannelTypes(ChannelType.GuildText));
      return interaction.update({ embeds: [], content: `Pick a channel for ${key}:`, components: [row] });
    } else if (sub === 'setchannel') {
      const key = rest[1];
      const chId = interaction.values[0];
      await updateGuildConfig(interaction.guild.id, { [key]: chId });
      return interaction.update({ embeds: [E.ok(`Updated ${key} → <#${chId}>.`)], components: [] });
    } else if (sub === 'setrole') {
      const key = rest[1];
      const ids = interaction.values;
      if (key === 'verified_role' || key === 'unverified_role') {
        await updateGuildConfig(interaction.guild.id, { [key]: ids[0] });
      } else {
        await updateGuildConfig(interaction.guild.id, { [key]: ids });
      }
      return interaction.update({ embeds: [E.ok(`Updated ${key}.`)], components: [] });
    }
  });

  // ---- Ticket select ----
  client.selects.set('ticket', async (interaction, client, rest) => {
    const categoryId = interaction.values[0];
    const guild = interaction.guild;
    const cfg = await getGuildConfig(guild.id);
    const existing = await q("SELECT * FROM tickets WHERE guild_id=$1 AND user_id=$2 AND status='open' AND category=$3",
      [guild.id, interaction.user.id, categoryId]);
    if (existing.rows.length) {
      return interaction.reply({ embeds: [E.err(`You already have an open ticket: <#${existing.rows[0].channel_id}>`)], ...EPHEMERAL });
    }
    const supportRoles = cfg.ticket_support_roles || [];
    const overwrites = [
      { id: guild.roles.everyone, deny: [PermissionsBitField.Flags.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] }
    ];
    for (const r of supportRoles) overwrites.push({ id: r, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] });
    const ch = await guild.channels.create({
      name: `ticket-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      type: ChannelType.GuildText,
      parent: cfg.ticket_category || null,
      permissionOverwrites: overwrites
    });
    const res = await q('INSERT INTO tickets (guild_id, channel_id, user_id, category) VALUES ($1,$2,$3,$4) RETURNING id',
      [guild.id, ch.id, interaction.user.id, categoryId]);
    await ch.send({ content: `<@${interaction.user.id}>`, embeds: [E.info(`Ticket #${res.rows[0].id} opened. Use \`/ticketclose\` to close.`).setTitle('Support Ticket')] });
    await interaction.reply({ embeds: [E.ok(`Ticket created: ${ch}`)], ...EPHEMERAL });
  });

  // ---- Panel buttons ----
  client.buttons.set('panel', async (interaction, client, rest) => {
    const type = rest[0];
    if (type === 'welcome' || type === 'farewell') {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`panelcfg:edit:${type}:title`).setLabel('Edit Title').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`panelcfg:edit:${type}:description`).setLabel('Edit Description').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`panelcfg:edit:${type}:color`).setLabel('Edit Color').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`panelcfg:reset:${type}`).setLabel('Reset').setStyle(ButtonStyle.Danger)
      );
      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`panelcfg:channel:${type}`).setLabel('Set Channel').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`panelcfg:preview:${type}`).setLabel('Preview').setStyle(ButtonStyle.Success)
      );
      await interaction.reply({ embeds: [E.info(`Configure **${type}** panel.`)], components: [row, row2], ...EPHEMERAL });
    } else if (type === 'ticket') {
      await interaction.reply({ embeds: [E.info('Use `/setup` → "Ticket Category" to set parent, and "Ticket Support Roles" to add staff. Then publish a ticket panel here.')],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('panelcfg:publish_ticket').setLabel('Publish Ticket Panel Here').setStyle(ButtonStyle.Success)
        )], ...EPHEMERAL });
    } else if (type === 'verify') {
      await interaction.reply({ embeds: [E.info('Use `/setup` → "Verified Role" and "Unverified Role" first. Then publish verification panel below.')],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('panelcfg:publish_verify').setLabel('Publish Verify Panel Here').setStyle(ButtonStyle.Success)
        )], ...EPHEMERAL });
    }
  });

  client.buttons.set('panelcfg', async (interaction, client, rest) => {
    const [action, type, field] = rest;
    if (action === 'reset') {
      if (type === 'welcome' || type === 'farewell') {
        await updateGuildConfig(interaction.guild.id, { [`${type}_config`]: {} });
      }
      return interaction.reply({ embeds: [E.ok(`${type} panel reset.`)], ...EPHEMERAL });
    }
    if (action === 'edit') {
      const modal = new ModalBuilder().setCustomId(`panelmodal:${type}:${field}`).setTitle(`Edit ${type} ${field}`);
      const input = new TextInputBuilder().setCustomId('value').setLabel(field).setStyle(field === 'description' ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    if (action === 'channel') {
      const row = new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder().setCustomId(`panelchan:${type}`).setPlaceholder('Pick channel').addChannelTypes(ChannelType.GuildText)
      );
      return interaction.reply({ content: 'Pick a channel:', components: [row], ...EPHEMERAL });
    }
    if (action === 'preview') {
      const cfg = await getGuildConfig(interaction.guild.id);
      const c = cfg[`${type}_config`] || {};
      const embed = new EmbedBuilder().setColor(c.color || CONFIG.colors.primary)
        .setTitle((c.title || `${type} — Preview`).replace(/{user\.name}/g, interaction.user.username))
        .setDescription((c.description || `Default ${type} description.`).replace(/{user}/g, `<@${interaction.user.id}>`).replace(/{server}/g, interaction.guild.name));
      return interaction.reply({ embeds: [embed], ...EPHEMERAL });
    }
    if (action === 'publish_ticket') {
      const cats = [{ label: 'General Support', value: 'general' }, { label: 'Report', value: 'report' }, { label: 'Other', value: 'other' }];
      const rows = [new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('ticket').setPlaceholder('Select a category').addOptions(cats)
      )];
      const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle('🎫 Support Tickets')
        .setDescription('Select a category to open a ticket. Staff will be with you shortly.');
      const msg = await interaction.channel.send({ embeds: [embed], components: rows });
      await updateGuildConfig(interaction.guild.id, { ticket_panel_channel: interaction.channel.id, ticket_panel_message: msg.id });
      return interaction.reply({ embeds: [E.ok('Ticket panel published.')], ...EPHEMERAL });
    }
    if (action === 'publish_verify') {
      const embed = new EmbedBuilder().setColor(CONFIG.colors.success).setTitle('✅ Verification')
        .setDescription('Click the button below to verify and gain access to the server.');
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('verify:go').setLabel('Verify').setStyle(ButtonStyle.Success)
      );
      const msg = await interaction.channel.send({ embeds: [embed], components: [row] });
      await updateGuildConfig(interaction.guild.id, { verify_channel: interaction.channel.id });
      return interaction.reply({ embeds: [E.ok('Verification panel published.')], ...EPHEMERAL });
    }
  });

  // Verify
  client.buttons.set('verify', async (interaction) => {
    const cfg = await getGuildConfig(interaction.guild.id);
    if (!cfg.verified_role) return interaction.reply({ embeds: [E.err('Verified role not configured.')], ...EPHEMERAL });
    const member = interaction.member;
    await member.roles.add(cfg.verified_role).catch(() => {});
    if (cfg.unverified_role) await member.roles.remove(cfg.unverified_role).catch(() => {});
    await logTo(interaction.guild, 'member', E.ok(`${interaction.user.tag} verified.`, 'Verification'));
    await interaction.reply({ embeds: [E.ok('You are verified.')], ...EPHEMERAL });
  });

  // Poll
  client.buttons.set('poll', async (interaction, client, rest) => {
    const action = rest[0];
    const msgId = interaction.message.id;
    const pollRes = await q('SELECT * FROM polls WHERE message_id=$1', [msgId]);
    const poll = pollRes.rows[0];
    if (!poll) return interaction.reply({ embeds: [E.err('Poll not found.')], ...EPHEMERAL });
    if (poll.closed) return interaction.reply({ embeds: [E.err('Poll is closed.')], ...EPHEMERAL });
    if (action === 'vote') {
      const idx = parseInt(rest[1], 10);
      const votes = poll.votes || {};
      const user = interaction.user.id;
      for (const k of Object.keys(votes)) votes[k] = votes[k].filter(id => id !== user);
      if (!votes[idx]) votes[idx] = [];
      votes[idx].push(user);
      await q('UPDATE polls SET votes=$1 WHERE message_id=$2', [votes, msgId]);
      const desc = poll.options.map((o, i) => `**${i + 1}.** ${o} — \`${(votes[i] || []).length} votes\``).join('\n');
      const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`📊 ${poll.question}`).setDescription(desc);
      await interaction.update({ embeds: [embed] });
    } else if (action === 'close') {
      if (poll.creator_id !== interaction.user.id && !isAdmin(interaction.member)) {
        return interaction.reply({ embeds: [E.err('Only the poll creator or admin can close it.')], ...EPHEMERAL });
      }
      await q('UPDATE polls SET closed=TRUE WHERE message_id=$1', [msgId]);
      const votes = poll.votes || {};
      const desc = poll.options.map((o, i) => `**${i + 1}.** ${o} — \`${(votes[i] || []).length} votes\``).join('\n');
      const embed = new EmbedBuilder().setColor(CONFIG.colors.danger).setTitle(`📊 ${poll.question} — CLOSED`).setDescription(desc);
      await interaction.update({ embeds: [embed], components: [] });
    }
  });

  // Suggest
  client.buttons.set('sugg', async (interaction, client, rest) => {
    const action = rest[0];
    const msgId = interaction.message.id;
    const res = await q('SELECT * FROM suggestions WHERE guild_id=$1 AND message_id=$2', [interaction.guild.id, msgId]);
    const sugg = res.rows[0];
    if (!sugg) return interaction.reply({ embeds: [E.err('Suggestion not found.')], ...EPHEMERAL });
    if (!isAdmin(interaction.member) && !(await isModerator(interaction.member, interaction.guild))) {
      return interaction.reply({ embeds: [E.err('Only staff can review suggestions.')], ...EPHEMERAL });
    }
    const map = { approve: 'approved', deny: 'denied', review: 'in review' };
    const status = map[action] || 'pending';
    await q('UPDATE suggestions SET status=$1, reviewed_by=$2 WHERE id=$3', [status, interaction.user.id, sugg.id]);
    const embed = EmbedBuilder.from(interaction.message.embeds[0]).setFields({ name: 'Status', value: `**${status}** by <@${interaction.user.id}>` });
    await interaction.update({ embeds: [embed] });
  });

  // Leave confirm
  client.buttons.set('leave', async (interaction, client, rest) => {
    const action = rest[0];
    if (action === 'cancel') return interaction.update({ embeds: [E.info('Cancelled.')], components: [] });
    if (action === 'confirm') {
      const gid = rest[1];
      const guild = client.guilds.cache.get(gid);
      if (!guild) return interaction.update({ embeds: [E.err('Bot not in that server.')], components: [] });
      await guild.leave();
      await interaction.update({ embeds: [E.ok(`Left **${guild.name}**.`)], components: [] });
      // Log to dev log if configured
      const cfg = await q('SELECT * FROM dev_config WHERE id=1');
      const ch = cfg.rows[0]?.bug_report_channel;
      if (ch) {
        const c = client.channels.cache.get(ch);
        if (c?.isTextBased()) c.send({ embeds: [E.warn(`Bot left **${guild.name}** (\`${guild.id}\`) — by ${interaction.user.tag}`, 'Leave logged')] }).catch(() => {});
      }
    }
  });

  // Serverlist pagination
  client.buttons.set('srvlist', async (interaction, client, rest) => {
    const page = parseInt(rest[0], 10);
    const guilds = Array.from(client.guilds.cache.values());
    const pages = paginate(guilds, 8);
    if (page < 0 || page >= pages.length) return interaction.deferUpdate();
    const embed = new EmbedBuilder().setColor(CONFIG.colors.primary).setTitle(`Servers (${guilds.length})`)
      .setDescription(pages[page].map(g =>
        `**${g.name}**\nID: \`${g.id}\` • Members: ${g.memberCount} • Owner: <@${g.ownerId}> • Created: <t:${Math.floor(g.createdTimestamp / 1000)}:D>`
      ).join('\n\n'))
      .setFooter({ text: `Page ${page + 1} / ${pages.length}` });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`srvlist:${page - 1}`).setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId(`srvlist:${page + 1}`).setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages.length - 1)
    );
    await interaction.update({ embeds: [embed], components: [row] });
  });

  // ---- Modals ----
  client.modals.set('panelmodal', async (interaction, client, rest) => {
    const [type, field] = rest;
    const value = interaction.fields.getTextInputValue('value');
    const cfg = await getGuildConfig(interaction.guild.id);
    const data = { ...(cfg[`${type}_config`] || {}) };
    if (field === 'color') {
      const m = value.match(/^#?([0-9a-f]{6})$/i);
      if (!m) return interaction.reply({ embeds: [E.err('Invalid color. Use #RRGGBB.')], ...EPHEMERAL });
      data.color = parseInt(m[1], 16);
    } else {
      data[field] = value;
    }
    await updateGuildConfig(interaction.guild.id, { [`${type}_config`]: data });
    await interaction.reply({ embeds: [E.ok(`Updated ${type}.${field}.`)], ...EPHEMERAL });
  });

  client.modals.set('setup', async (interaction) => {
    await interaction.reply({ embeds: [E.ok('Saved.')], ...EPHEMERAL });
  });

  // Panel channel select
  client.selects.set('panelchan', async (interaction, client, rest) => {
    const type = rest[0];
    const chId = interaction.values[0];
    await updateGuildConfig(interaction.guild.id, { [`${type}_channel`]: chId });
    await interaction.update({ embeds: [E.ok(`${type} channel set to <#${chId}>.`)], components: [] });
  });
}

// ============================================================================
// REMINDER LOOP
// ============================================================================
let reminderInterval = null;
function startReminders(client) {
  if (reminderInterval) return;
  reminderInterval = setInterval(async () => {
    try {
      const res = await q('SELECT * FROM reminders WHERE due_at <= NOW() LIMIT 50');
      for (const r of res.rows) {
        const guild = client.guilds.cache.get(r.guild_id);
        if (!guild) { await q('DELETE FROM reminders WHERE id=$1', [r.id]); continue; }
        const ch = guild.channels.cache.get(r.channel_id);
        if (ch?.isTextBased()) {
          await ch.send({ content: `<@${r.user_id}> ⏰ Reminder: ${r.content}` }).catch(() => {});
        }
        await q('DELETE FROM reminders WHERE id=$1', [r.id]);
      }
    } catch (e) { console.error('reminder loop:', e.message); }
  }, 15000);
}

// ============================================================================
// CLIENT SETUP
// ============================================================================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User, Partials.GuildMember]
});

client.commands = new Map();
client.buttons = new Map();
client.selects = new Map();
client.modals = new Map();

for (const [name, cmd] of commands) client.commands.set(name, cmd);
registerUI(client);

// ============================================================================
// EVENT HANDLERS
// ============================================================================
client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const cmd = client.commands.get(interaction.commandName);
      if (!cmd) return;
      if (interaction.guild) {
        const ok = await checkCommandPermission(interaction);
        if (!ok) return interaction.reply({ embeds: [E.err('You lack permission to use this command.')], ...EPHEMERAL });
      }
      await cmd.execute(interaction, client);
    } else if (interaction.isButton()) {
      const [ns, ...rest] = interaction.customId.split(':');
      const h = client.buttons.get(ns);
      if (h) await h(interaction, client, rest);
    } else if (interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isUserSelectMenu()) {
      const [ns, ...rest] = interaction.customId.split(':');
      const h = client.selects.get(ns);
      if (h) await h(interaction, client, rest);
    } else if (interaction.isModalSubmit()) {
      const [ns, ...rest] = interaction.customId.split(':');
      const h = client.modals.get(ns);
      if (h) await h(interaction, client, rest);
    }
  } catch (e) {
    console.error('Interaction error:', e);
    const reply = { embeds: [E.err(e.message || 'Error')], ...EPHEMERAL };
    if (interaction.deferred || interaction.replied) interaction.followUp(reply).catch(() => {});
    else interaction.reply(reply).catch(() => {});
  }
});

client.on('messageCreate', async (message) => {
  if (!message.guild || message.author.bot) return;
  try {
    const afkDel = await q('DELETE FROM afk WHERE guild_id=$1 AND user_id=$2 RETURNING *', [message.guild.id, message.author.id]);
    if (afkDel.rowCount) {
      message.channel.send({ content: `Welcome back <@${message.author.id}>, I removed your AFK.` }).catch(() => {});
    }
    if (message.mentions.users.size) {
      for (const [uid] of message.mentions.users) {
        if (uid === message.author.id) continue;
        const a = await q('SELECT * FROM afk WHERE guild_id=$1 AND user_id=$2', [message.guild.id, uid]);
        if (a.rows[0]) {
          message.reply({ content: `<@${uid}> is AFK: ${a.rows[0].reason || 'AFK'}`, allowedMentions: { repliedUser: false } }).catch(() => {});
        }
      }
    }
    await honeypotCheck(message);
    await antispamCheck(message);
    await chatbotHandle(client, message);
  } catch (e) { console.error('messageCreate:', e.message); }
});

client.on('guildMemberAdd', async (m) => {
  try { await antiraidCheck(m); await sendWelcome(m); } catch (e) { console.error('memberAdd:', e.message); }
});

client.on('guildMemberRemove', async (member) => {
  try {
    const cfg = await getGuildConfig(member.guild.id);
    if (!cfg.farewell_channel) return;
    const ch = member.guild.channels.cache.get(cfg.farewell_channel);
    if (!ch?.isTextBased()) return;
    const f = cfg.farewell_config || {};
    const embed = new EmbedBuilder().setColor(f.color || CONFIG.colors.neutral)
      .setTitle(applyPlaceholders(f.title || 'Goodbye {user.name}', { member, guild: member.guild }))
      .setDescription(applyPlaceholders(f.description || '{user} left {server}.', { member, guild: member.guild }))
      .setTimestamp();
    if (f.thumbnail) embed.setThumbnail(f.thumbnail);
    if (f.image) embed.setImage(f.image);
    await ch.send({ embeds: [embed] });
  } catch (e) { console.error('farewell:', e.message); }
});

client.on('guildBanAdd', async (ban) => {
  try {
    const guild = ban.guild;
    const sec = await getSecurity(guild.id);
    if (!sec.antinuke?.enabled) return;
    const logs = await guild.fetchAuditLogs({ type: 22, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && Date.now() - entry.createdTimestamp < 15000) {
      await antinukeCheck(guild, 'ban', entry.executor.id);
    }
  } catch {}
});

client.on('channelDelete', async (ch) => {
  if (!ch.guild) return;
  try {
    const logs = await ch.guild.fetchAuditLogs({ type: 12, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && entry.target?.id === ch.id && Date.now() - entry.createdTimestamp < 15000) {
      await antinukeCheck(ch.guild, 'channel', entry.executor.id);
    }
  } catch {}
});

client.on('roleDelete', async (role) => {
  if (!role.guild) return;
  try {
    const logs = await role.guild.fetchAuditLogs({ type: 32, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && entry.target?.id === role.id && Date.now() - entry.createdTimestamp < 15000) {
      await antinukeCheck(role.guild, 'role', entry.executor.id);
    }
  } catch {}
});

client.once('clientReady', async () => {
  console.log(`Logged in as ${client.user.tag} — ${commands.size} commands loaded.`);
  // Restore presence from DB
  try {
    const res = await q('SELECT * FROM bot_presence WHERE id=1');
    if (res.rows[0]) applyPresence(client, res.rows[0]);
    else client.user.setActivity('over the server', { type: ActivityType.Watching });
  } catch { client.user.setActivity('over the server', { type: ActivityType.Watching }); }
  startReminders(client);
});

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));

// ============================================================================
// DEPLOY / START
// ============================================================================
async function deployCommands() {
  const rest = new REST({ version: '10' }).setToken(CONFIG.token);
  const body = Array.from(commands.values()).map(c => c.data.toJSON());
  if (CONFIG.guildId) await rest.put(Routes.applicationGuildCommands(CONFIG.clientId, CONFIG.guildId), { body });
  else await rest.put(Routes.applicationCommands(CONFIG.clientId), { body });
  console.log(`Registered ${body.length} commands.`);
}

(async () => {
  await q(SCHEMA);
  await q(`INSERT INTO dev_config (id) VALUES (1) ON CONFLICT DO NOTHING`);
  const mode = process.argv[2];
  if (mode === 'deploy') {
    await deployCommands();
    process.exit(0);
  }
  await client.login(CONFIG.token);
})().catch(e => { console.error(e); process.exit(1); });

# Pohlar Discord Bot

Complete Discord bot with moderation, tickets, protection systems, welcome/farewell,
verification, logging, panels, polls, suggestions, AFK, reminders, and a built-in
keyword-based chatbot.

## Requirements
- Node.js 20+
- PostgreSQL 13+

## Setup

1. Install dependencies:
   npm install

2. Configure environment:
   cp .env.example .env
   Fill in DISCORD_TOKEN, CLIENT_ID, DATABASE_URL, and BOT_OWNER_ID.

3. Create the database (once):
   createdb pohlar
   The bot creates all tables automatically on first start.

4. Register slash commands:
   npm run deploy

5. Start the bot:
   npm start

## Commands

Setup:   /setup /panelsetup /honeypotsetup
Mod:     /ban /kick /timeout /untimeout /warn /warnings /clearwarnings /purge
         /slowmode /lock /unlock /lockall /unlockall /nickname /cases /softban
Info:    /userinfo /serverinfo /channelinfo /roleinfo /modstats /modlogs
Tickets: /ticketclose /ticketclaim /ticketadd /ticketremove /ticketrename /tickettranscript
Protect: /antispam /antiraid /antinuke /automod /lockdown /unlockdown
Roles:   /role add|remove
Utility: /say /embed /poll /suggest /afk /remind set|list|cancel

## Chatbot
Pohlar responds to mentions and direct replies only. No external AI used.

## License
MIT

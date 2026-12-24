Devin Sidebar Enhanced for Paseo adds a compact hierarchical sidebar, session status indicators, safe tab hiding and session management for Paseo.

## Features

- Host, project, workspace, folder and parent/child trees, with state filters and search.
- Context menu for open, hide, child creation, rename, pin, protect, history, archive, restore and delete.
- Safe tab hiding and reopening from the sidebar or session list.
- Conversation history search and Markdown / JSON export.
- Devin child sessions inherit an editable parent summary generated through the configured Devin ACP provider.
- Saved Paseo agent profiles can configure a Devin child or independent session with its provider, model, mode, thinking depth, options and system prompt.
- Devin sessions use the installed Devin CLI (NEXT or stable), shared with the "Devin CLI" plugin when it is installed.
- Devin Desktop folder and parent synchronization from a temporary read-only database copy.
- Devin usage quota from Devin's own server, using the login saved by Devin Next (sent nowhere else, never stored or logged).
- Archive and permanent delete require explicit typed confirmation and re-check the target. Running sessions, open tabs and surviving children can be affected and are reported in the confirmation.

## Setup

Requires Paseo >=0.21.6 <0.23.0. Select Devin Sidebar Enhanced for Paseo in Settings → Sidebar → Sidebar view. Choose Default to return to the built-in view. Disable Safe Tabs when using this plugin.

## Data and limitations

The plugin reads Paseo session metadata, requested conversation timelines and applicable Devin Desktop state. It stores its own settings in Paseo and invokes Paseo APIs or CLI for confirmed operations. Devin state locations are resolved from environment variables. The private database format may change with Devin updates. Summary generation uses a Devin ACP process and may consume quota. Multi-client destructive operations are subject to concurrent changes.

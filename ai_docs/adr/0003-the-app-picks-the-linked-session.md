# The app lists the open sessions and the person picks the linked one

Until now a map was linked from inside the session: Claude ran `flow-map link <folder>`, which copied the session's socket and token (read from its own environment) into the app's data directory. We decided that the person can also link a map from the app: the app lists the open Claude Code sessions, ranks the ones that fit the map, and links the one the person picks. The in-session `link` stays as it is.

This decision revisits the reason behind [ADR 0002](0002-the-app-never-touches-claude-settings.md) that the session token is a credential the app must guard. It does not touch its main rule: the app still never edits the user's Claude Code settings.

## What was checked (2026-11-20, Claude Code 2.1.329, macOS)

- **The token is not a barrier on macOS and Linux.** The documentation of cross-session messaging says the `auth` line is optional there, and that what protects the inbox socket is that only the user's operating-system account can use it. The token only proves the message comes from a child of the session. A message sent without it arrives like one that asserts no permission class: it is delivered to a session that asks for permissions, and held for approval in one that bypasses them. Verified by sending a harmless message without `auth` to a live session: it arrived as a message from another session.
- **Listing has a supported way:** `claude agents --json` (`pid`, `cwd`, `status`, `name`, `sessionId`, `kind`). It does not return the socket.
- **Sending has no supported way.** There is no `claude send` and no API. The `{"type":"user","message":...}` line is documented nowhere; it is [what the spike found](../session-socket.md).
- **The registry `~/.claude/sessions/<pid>.json` is undocumented.** It holds `messagingSocketPath`, the only place the app can get the socket from without the session's environment. The `.key` files beside it are not the messaging token (checked); what they are is unknown, and the app does not read them.

## Decision

- The app lists sessions with `claude agents --json`, drops the dead ones (the pid is gone, or the socket refuses a connection: `isSessionAlive`) and ranks the rest.
- Ranking: first the sessions whose `cwd` contains the map folder (longest `cwd` first), then the rest; inside each group, idle before busy, then the most recently updated. Matching by exact folder alone does not work: the map usually lives inside the repo, and many sessions can share one `cwd`.
- The socket comes from `messagingSocketPath` in the registry. If the registry or the field is missing, the session shows as not linkable from the app, with the in-session `link` as the way out.
- Before linking, the app shows the session's name, `cwd` and status, and asks for confirmation. Sending to the wrong session puts a prompt into another project, and into the work of a busy one.
- A link made from the app stores only the socket and the session id, never a token. The messages go without the `auth` line.

## Considered Options

- **Keep linking only from inside the session:** rejected because it makes the person leave the app and cannot tell which of many open sessions is the right one.
- **Read the `.key` files or the sessions' environment to get a token:** rejected. Their meaning is unknown, and the token is not needed.
- **A mod in every session, or Channels:** both are documented ways to push messages into a session, but each session has to be prepared beforehand, which is the step we want to remove.

## Consequences

- The app depends on two things Claude Code does not promise: the registry file and the wire format of the message. A new version can break both without warning. The app must fail with a clear message ("this session cannot be reached from the app, link it from inside it") and the in-session `link` must keep working.
- The real barrier against a wrong or unwanted message is each session's `crossSessionInbound` setting, not the token. `hold` and `refuse` cannot be told apart from the sender's side, as before: the app promises "sent", nothing more.
- A session in bypass mode holds the message until its user approves it. The app has to say so instead of showing it as delivered.
- The wording "the linked session's token is a credential" in `AGENTS.md` applies only to links made from inside a session. Changing it is part of the story that builds this, not of this decision.
- Still to verify before building: a message sent to a session in bypass mode, and why the socket lives in `/tmp/cc-socks/` here when the documentation says `/tmp/cc-socks-<uid>`.

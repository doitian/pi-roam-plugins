# Changelog

## [0.1.0]

### Added

- All of a message can be selected and copied: its title, body, questions, payload, replies and history. The popup over
  text selected in a review has Copy.
- hc-inbox-tui's keys for what the page has too: move, scroll, answer, review, forward, Linear, payload, done and
  dismiss; `?` lists them. The inbox takes the keyboard when it is
  opened from the rail. A key that would drop unsent answers, notes or a reply asks first, as Done and Dismiss do.
- The inbox's row in the coding app's rail shows how many messages wait for you, also while the inbox isn't open.
- A live HC Inbox view for hc-inbox: pending/triage/done lists, message detail, questions, replies, forwarding, Linear
  tracking, and reviews.
- Markdown reviews with Mermaid diagrams, text-selection annotations exported in Plannotator's Markdown shape, and
  approve/approve-with-notes/request-changes actions.
- Folder browsing and colored diff reviews (base, commit, PR, staged, unstaged, uncommitted).

### Changed

- The list shows two lines of a title.
- A message is at most as wide as a session's text; it and the list are centred together.
- The inbox follows hc-inbox-server's events instead of asking every two seconds: lists and the open message change as
  it happens. An inbox that isn't in view is sent no lists.
- The tabs are Pending, Tracking (messages tracked in Linear, no longer among the pending ones) and All, which has the
  messages in triage and the finished ones, each with its state.
- Selecting text in a review opens Approve, Comment and Reject at the mouse. A comment is written there, so the document
  stays where it is.
- Annotated passages stay marked in the document: approved, commented or rejected. Click one to read or remove its note.
- Finishing a message slides it away and the next one in, and what was done is said at the foot of the inbox with the
  finished message's title, no longer under the next one's.
- Annotations quote the Markdown source with its lines and are sent in document order, as plannotator-tui's are.

### Fixed

- Text selected by touch can be annotated: Approve, Comment, Reject and Copy come up at the foot of the screen.
- An own answer under Other and the choices of a question exclude each other: writing one clears the other.
- Sequence diagrams with a semicolon in a label are drawn instead of showing their source.
- Selections and marks run through inline code without gaps, and half-selected code or links are quoted whole.

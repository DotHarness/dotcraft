# DotCraft Memory Journal Specification

| Field | Value |
|-------|-------|
| **Version** | 0.26.1 |
| **Status** | Draft |
| **Date** | 2026-12-28 |
| **Related Specs** | [Memory](memory.md), [Dreams](dreams.md), [Desktop Client](../clients/desktop-client.md) |

Purpose: Define how Desktop presents memory: the user reads it as a journal, deletes it, and hands off creation and edits to the agent. Desktop holds no memory of its own: memory stays in the stores, so the agent behaves the same in every client.

## 1. Surfaces

| Surface | What it holds |
|---------|---------------|
| Settings › Personalization | The **Memory journal** card above the Memory group, which opens the journal (§2). |
| Memory dialog | A read-only modal dialog for viewing a memory, deleting it, or starting a chat to edit it, opened from the journal or thread **Sources** (§2.1, §3). |
| Summary | The memories a thread used, listed under **Sources** (§3). |
| Assistant message action | **Remember**, which quotes the message into the Composer and asks the agent to save it (§4). |

Every read and write goes through the AppServer of the project that owns the memory: memory files through the file system methods, and stores and Dreams through their memory and Dreams methods. The surfaces therefore work the same against local and remote workspaces. The journal card, the dialog, and **Remember** need `capabilities.memoryManagement`, and tidying needs `capabilities.dreams`. Each is absent without its capability, and the journal checks the memory and Dreams capabilities of each project it covers.

Memory has no view or navigation entry of its own. The journal opens as a page inside Settings › Personalization, with a breadcrumb back to it, and never as a side sheet.

## 2. Journal

The journal presents memory as a diary the agent keeps: an opening entry, then one entry per day, newest first. It tells what changed since the user last looked before asking them to browse. Its text says that memory was tidied, and leaves the name Dreams to the setting.

- **Coverage.** The journal covers every connected project, local or remote, the default Chat workspace, and the personal store. Projects on one computer share its personal store and may attach the same store, so each such store is counted once per computer. Each project loads on its own: one that fails shows a line naming it with a retry, and the rest stay.
- **Scope picker.** A select at the trailing edge of the page's header chooses what the whole page covers: **All projects**, **Personal memory** when a project offers it, one project, or Chats. It starts at **All projects** each time the journal opens and never changes the foreground project. A project covers its workspace, agent, automation, and attached stores, without the personal store. Projects that are not running are not listed, and the journal never starts one.
- **Latest entry.** The card, which always covers all projects, and the opening entry both show the newest day on which memory changed, leaving out read-only stores. When a Dreams run changed memory that day, the entry is the latest such run in any covered project: its summary, the project it belongs to while several are covered, and a sealed envelope holding the names of the memories it changed. Otherwise the day is still being written: the descriptions of its three most recent memories, and an open page that lists their names. The day alone decides which, so a memory saved after a run does not reopen that day's envelope. With no memory changes at all, the text explains memory and the page is blank. The artwork is never a control.
- **Card.** Settings › Personalization opens with a card that shows the latest entry. The whole card opens the journal. It appears once the foreground project and the projects on this computer have loaded, without waiting for remote ones.
- **Opening entry.** The journal starts with the latest entry. While a run is in progress it says so instead, with the letter in an envelope that is not sealed yet. When the newest run of a covered project failed, one line gives its date and message, and the project while several are covered. Only the most recent such failure shows.
- **Tidying.** **Tidy now** starts runs through `dreams/run`, shows progress until `dreams/status` reports them settled, and reports one outcome. With one project chosen it always runs there. With all projects it runs only in those with something new, so an unchanged project uses no model: a project has something new when a memory in its workspace store, or in an agent store that was tidied before, changed after that store's last successful run. With nothing new anywhere it says so and starts nothing. It is absent for **Personal memory**, which Dreams does not consolidate, and where Dreams is off. While Dreams is off and memory is on, **Turn on tidying** takes its place: it sets `Dreams.Enabled` in the user layer, and one short line beside it says what tidying does and that it uses the user's model. It is not offered for a project on another computer, whose user layer it would not change, or for **Personal memory**. Dreams stays off until the user turns it on. Without Dreams on the server there is neither button, and every entry is a page.
- **Activity.** While any memory exists, a band shows the number of memories, how many changed in the last seven days, and the number of successful Dreams runs once there is one, next to a grid of the last 18 weeks. A day counts the distinct memories changed on it, from the last-modified dates of memories and the changes of successful runs, so an edit that a later edit replaced is not counted. Read-only stores do not count toward the grid or the seven-day number.
- **Search.** One field covers the name, description, and body of memories, the summary of runs, and the names of projects. There are no other filters.
- **Run details.** A run does not open, and its [internal Thread](dreams.md#65-generation) is not listed among chats. Its diffs, failed and skipped runs, and archiving stay in Dashboard ([Dreams](dreams.md)).
- **Days.** A day lists the memories last modified on it and the successful Dreams runs that changed memory on it, latest first. A memory shows as a line that reads as a sentence: its description, or its name when it has none, then one quiet line that says whose memory it is. That line leads with the owner: the project by its own icon and name, or the personal, agent, or shared store by a marker for its kind and its name. The memory's type, when it has one, and its name follow. An agent or automation store also names its project, and a personal or attached store on another computer names that computer. A run says how many memories it tidied and in which project, with its summary and the changed memories by name. A name opens that memory. A memory whose last change came from a run belongs to that run and has no line of its own. The run shown in the opening entry does not repeat its summary. Files keep only their last change, so an earlier edit leaves no entry.
- **Ask bar.** A single-row Composer with [voice input](voice-input.md) stays at the bottom, both to ask about memory and to add something to remember. Sending starts a new chat with the message, introduced as being about the user's memory, and opens that chat. The chat starts in the chosen project, whose memory it can read, and otherwise in the current one. If the chat cannot start, the journal stays open with the text and an error. The bar is hidden while memory is off, since the new chat could neither read nor save memory.

Within a project, the journal covers every store from `memory/listStores`. It stores nothing of its own.

### 2.1 Memory Dialog

Opening a memory opens a read-only modal dialog over the current page, 600px wide, that reads as a page of the journal. The date of its last change comes first, then its description as the headline, or its name when it has none, then the same quiet line as in the journal, and the rendered Markdown `body`. The dialog grows with the window so a typical memory reads without scrolling.

- **Edit** sits at the right of the footer for writable memories. It closes the dialog and stages a new chat in the project that owns the memory, switching to that project when needed, with a localized prompt naming the memory file (and its store when personal or scoped), without sending it, so the user can describe the change and let the agent update both the file and index.
- **Delete** sits at the left of the footer for writable memories and removes the file and its index line after confirmation.
- The header close button, backdrop click, and Escape dismiss the dialog and leave Settings open. A memory in a read-only store says so in its quiet line and has no footer.

Deletions and agent edits update the memory files directly, so they reach running threads through the memory index section like any other change.

### 2.2 Index Upkeep

Desktop keeps each writable workspace or scope store's index in step with its files without asking the user, and does not offer the index for editing. Each time it loads such a store of the foreground project, it appends a pointer line, with the description as the hook, for every memory file no index line links to, and removes pointer lines whose memory file is missing. It leaves every other line alone, including grouped or free-form lines the agent wrote, since Core already asks the agent to tidy those. The write checks that the index is unchanged since it was read and is skipped on a conflict until the next load. Loading the personal store or another project's stores never rewrites an index, so work under way elsewhere is not disturbed by browsing.

## 3. Summary Sources

A thread's Summary lists the memories the thread read or wrote under **Sources**, each named by its file, over the same recent Turns as its other sources ([Desktop Client](../clients/desktop-client.md)). The Sources tab also notes how the chat used each memory: recalled, updated, or both. Memories come from the marks Core puts on file tool calls ([Memory](memory.md#8-presentation)) and are never guessed from paths. `MEMORY.md` is not listed. Selecting a memory opens its dialog over the conversation.

## 4. Remember Action

An assistant message gets a **Remember** action while memory is enabled. With `Memory.Enabled` off the agent cannot save, so the action is hidden. It quotes the whole message into the thread's Composer as an annotation, with a localized request to save the reply's key points to memory, and focuses the Composer. The request fills an empty Composer. When the user has already typed a draft, or the message is in a side chat, it rides on the annotation as its comment instead, so it is never dropped. Clicking again on the same message replaces its quote rather than adding another. The agent then decides what to keep, how to name it, and which store it belongs in. Nothing is sent until the user sends it, so the action never writes memory on its own.

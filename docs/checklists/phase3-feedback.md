# Phase 3 feedback: click-through checklist

Tick each item (`- [ ]`) by clicking through the app at http://127.0.0.1:5173. Start with the Graph and the agent panel closed. For the steps that need pending items, have at least one agent with a permission request and one with a suggestion waiting.

Each item lists what to click and what should happen. The last line of each item is an edge case to try.

## Top stats line

- [ ] **1. Requests item.** The Graph's top line reads "N agents · N working · N idle". A "Requests" item sits next to it, always.
  - With nothing waiting, the Requests item reads "0 requests" in dim grey.
  - Let an agent ask for something (or wait for one). The count turns amber, for example "2 requests".
  - Open an agent's tab (for example researcher) so its panel is showing. Click the Requests item. The inbox opens and lists pending requests from every agent, not only that agent.
  - *Edge case:* with the researcher tab open, click the Requests item. The inbox still shows requests from the orchestrator too.

## Inbox

- [ ] **2. Moving the inbox.** Drag the inbox by its header (the row with "Inbox").
  - Let go near the middle of the screen. The inbox snaps to the left or right edge, whichever is nearer.
  - Reload the page (F5). The inbox is still on the same side.
  - Open an agent panel by clicking a node. Move the inbox to the right side. The inbox sits beside the panel, and neither one covers the other.
  - Move the inbox back to the left. Both the inbox and the panel are visible.
  - *Edge case:* drag the inbox to the very top of the screen and let go. It still ends up on one edge, and the header stays visible.

- [ ] **3. Permission cards.** Find a permission request card in the inbox (a card with a "Bash" tool pill).
  - The first line under the title is what the command is for, the agent's own description. It is labelled as the agent's description so you can tell it apart from the command.
  - The command itself is hidden. Click "Show command". The command appears in a grey box with a "$" at the start.
  - Check the card for a warning-free short command. No "Long command" warning shows.
  - *Edge case:* open a permission card whose command is long. The "Long command, read carefully" warning shows before you click "Show command".

## Permission switch

- [ ] **4. Bypass.** Note how many permission cards are waiting, and that at least one agent question or suggestion is waiting too. Then switch the top permission switch to Bypass.
  - Every waiting permission card disappears from the inbox and from the Requests tabs. The agents that were waiting keep working.
  - The agent question and the suggestion stay in the inbox. Bypass does not answer them.
  - *Edge case:* while still on Bypass, give an agent a task that needs a command approval. No permission card appears in the inbox.
  - Switch back to the normal mode. The next time an agent needs a command approval, a permission card appears in the inbox again.

## Agent panel and chat

- [ ] **5. Panel width.** Open an agent panel. Move the mouse to the panel's left edge until the cursor shows a resize arrow. Drag left.
  - The panel gets wider. Drag right and it gets narrower.
  - Double-click the same left edge. The panel goes back to its default width.
  - *Edge case:* drag the edge as narrow as it will go. The close button and the tabs (Chat, Requests, and so on) stay visible.

- [ ] **6. Chat height.** Open an agent panel on the Chat tab. Find the thin line between the top part of the panel (name, context, tabs) and the chat messages.
  - Drag that line down. The chat area gets taller and shows more messages.
  - Drag it up. The chat gets shorter and the top part gets bigger.
  - *Edge case:* drag the line up as far as it goes. The text box for sending messages is still on screen and usable.

- [ ] **7. Sizes stay put.** Set the panel width and the chat height on researcher.
  - Click another agent such as orchestrator. The panel has the same width and the same chat height as on researcher.
  - Close the panel with Esc, then click researcher again. The same width and height come back.
  - *Edge case:* hard-reload the page (Ctrl+Shift+R) and open a panel. The width and height are the ones you set before the reload, not the defaults.

- [ ] **8. Long messages from other agents.** Open a chat that has a message from another agent of about ten lines.
  - The message shows about six lines, then an "Expand" button.
  - Click "Expand". The full message shows.
  - A short message from another agent (two or three lines) shows in full with no "Expand" button.
  - *Edge case:* in the same chat, your own long message and the agent's own long reply show in full with no "Expand" button, even though they are longer than six lines.

## Graph

- [ ] **9. Double-click on empty space.** Open the panel for researcher. Double-click an empty part of the graph, with no node and no line under the pointer.
  - The agent side panel closes. The researcher tab is still in the tab bar at the top.
  - Click a node (an agent). The panel opens as before.
  - Single-click empty space, shift-drag to select some nodes, and right-click a node. Each one behaves the same as it did before this change.
  - *Edge case:* with no panel open, double-click empty space. Nothing happens and nothing breaks.

---

## Things the brief does not say

Confirm these with the builder before ticking the items that depend on them.

- The exact wording of the Requests item: "3 requests", or "Requests 3".
- The labels on the Bypass switch, and where the switch sits.
- Whether "Show command" turns into a hide control once the command is open.
- The default panel width and any minimum or maximum panel width.
- Whether clicking a tab reopens a panel that was closed by a double-click on empty space.

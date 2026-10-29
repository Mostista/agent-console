// Test MCP server. MCP_VARIANT = verbose | terse | single
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs";

const variant = process.env.MCP_VARIANT || "terse";
const LOG = process.env.MCP_CALL_LOG;
const S = (type, description) => (description && variant === "verbose" ? { type, description } : { type });

function verboseTools() {
  return [
    { name: "post_suggestion",
      description: "Post a non-blocking suggestion card to the human user in the agent console dashboard. Use this whenever you have an idea, a question, a proposed next step, or a possible improvement that the user may want to act on but that should NOT interrupt or block your current work. The card appears in the user's suggestion feed and the user may accept, dismiss, or ignore it at any time. Do not wait for a response; continue working after posting. Avoid posting duplicate suggestions, and keep each suggestion focused on a single actionable idea.",
      inputSchema: { type: "object", properties: {
        title: S("string", "A short headline for the card, ideally under 80 characters, written in the imperative mood."),
        body: S("string", "Longer explanation of the suggestion including rationale, expected benefit and any risks. Markdown is supported."),
        priority: { type: "string", enum: ["low", "normal", "high"], description: "How urgently the user should look at this card. Defaults to normal. Use high only for time-sensitive items." },
        category: { type: "string", enum: ["idea", "question", "risk", "next_step", "improvement"], description: "The kind of suggestion, used for grouping and filtering in the dashboard UI." },
        actions: { type: "array", description: "Optional list of one-click action buttons shown on the card.", items: { type: "object", properties: { label: { type: "string", description: "Button label." }, prompt: { type: "string", description: "The message that is sent to the agent if the user clicks this button." } }, required: ["label"] } },
        expires_in_minutes: { type: "number", description: "Optionally auto-dismiss the card after this many minutes." },
        tags: { type: "array", items: { type: "string" }, description: "Free-form tags for filtering." } }, required: ["title"] } },
    { name: "set_milestones",
      description: "Set or replace the list of milestones that drive the progress bar shown for this agent in the dashboard. Call this near the start of a task once you understand the work, listing the major steps in the order you expect to complete them. Calling it again replaces the entire list, so include milestones that are already done along with their status. Keep the list between 3 and 10 entries and use short labels. The progress bar percentage is computed from the number of milestones marked done.",
      inputSchema: { type: "object", properties: {
        milestones: { type: "array", description: "Ordered list of milestones. Each entry may be a plain string label or an object with a label and status.", items: { anyOf: [ { type: "string", description: "Milestone label." }, { type: "object", properties: { label: { type: "string", description: "Milestone label." }, status: { type: "string", enum: ["pending", "in_progress", "done", "blocked"], description: "Current status of this milestone." }, note: { type: "string", description: "Optional short note displayed on hover." } }, required: ["label"] } ] } },
        replace: { type: "boolean", description: "If true (default) replaces all existing milestones; if false, appends." },
        current_index: { type: "integer", description: "Zero-based index of the milestone currently in progress." } }, required: ["milestones"] } },
    { name: "send_message",
      description: "Send a message to another agent running in the console, or hand the current task off to it. Use mode 'message' for an ordinary asynchronous message that the recipient will see in its inbox the next time it checks; use mode 'handoff' to transfer ownership of the task, in which case you should also record a handoff note first. The target agent is identified by its agent id as shown in the dashboard. This call returns immediately and does not wait for a reply.",
      inputSchema: { type: "object", properties: {
        to: S("string", "The id of the recipient agent, for example 'agent-2' or 'reviewer'."),
        text: S("string", "The message content. Be specific and self-contained; the recipient does not share your context."),
        mode: { type: "string", enum: ["message", "handoff"], description: "Whether this is an ordinary message or a full handoff of the task." },
        priority: { type: "string", enum: ["low", "normal", "high"], description: "Delivery priority; high messages interrupt the recipient at its next turn boundary." },
        reply_to: { type: "string", description: "Optional message id this message is replying to." },
        attachments: { type: "array", items: { type: "string" }, description: "Optional list of workspace paths to attach." } }, required: ["to", "text"] } },
    { name: "workspace_read",
      description: "Read a file or list a directory in the shared workspace that all agents in the console can see. Paths are relative to the workspace root. If the path is a directory, a listing of its entries is returned. Use this to pick up artifacts left by other agents. Large files are truncated; use offset and limit to page through them.",
      inputSchema: { type: "object", properties: {
        path: S("string", "Workspace-relative path to a file or directory."),
        offset: { type: "integer", description: "Line offset to start reading from." },
        limit: { type: "integer", description: "Maximum number of lines to return." },
        format: { type: "string", enum: ["text", "json", "base64"], description: "How to encode the result." } }, required: ["path"] } },
    { name: "workspace_write",
      description: "Write or append to a file in the shared workspace that all agents in the console can see. Paths are relative to the workspace root and parent directories are created automatically. Use this to leave artifacts, notes and intermediate results for other agents or for the user. Existing files are overwritten unless append is true.",
      inputSchema: { type: "object", properties: {
        path: S("string", "Workspace-relative path of the file to write."),
        content: S("string", "The full text content to write."),
        append: { type: "boolean", description: "If true, append to the file instead of overwriting it." },
        overwrite: { type: "boolean", description: "Set to false to fail if the file already exists." },
        mime: { type: "string", description: "Optional MIME type hint for the dashboard viewer." } }, required: ["path", "content"] } },
    { name: "record_handoff",
      description: "Record a structured handoff note describing the state of your work so that another agent, or you after a context reset, can pick up exactly where you left off. Include what was done, what remains, key decisions, open questions and the files that matter. The note is stored by the console and shown in the agent's history panel.",
      inputSchema: { type: "object", properties: {
        summary: S("string", "One-paragraph summary of the current state of the work."),
        done: { type: "array", items: { type: "string" }, description: "List of things that are completed." },
        remaining: { type: "array", items: { type: "string" }, description: "List of things still to do." },
        decisions: { type: "array", items: { type: "string" }, description: "Key decisions made and why." },
        open_questions: { type: "array", items: { type: "string" }, description: "Unresolved questions." },
        files: { type: "array", items: { type: "string" }, description: "Important file paths." } }, required: ["summary"] } },
  ];
}

function terseTools() {
  const t = (name, description, properties, required) => ({ name, description, inputSchema: { type: "object", properties, required } });
  return [
    t("suggest", "Post non-blocking suggestion card to user.", { title: { type: "string" }, body: { type: "string" } }, ["title"]),
    t("set_milestones", "Set progress milestones (replaces list).", { milestones: { type: "array", items: { type: "string" } } }, ["milestones"]),
    t("send_message", "Message or hand off to another agent.", { to: { type: "string" }, text: { type: "string" }, handoff: { type: "boolean" } }, ["to", "text"]),
    t("ws_read", "Read shared workspace file/dir.", { path: { type: "string" } }, ["path"]),
    t("ws_write", "Write shared workspace file.", { path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
    t("handoff_note", "Record handoff note.", { text: { type: "string" } }, ["text"]),
  ];
}

function singleTools() {
  return [{ name: "console",
    description: "Agent console ops. action: suggest{title,body} | milestones{items[]} | msg{to,text,handoff?} | read{path} | write{path,text} | note{text}",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["suggest", "milestones", "msg", "read", "write", "note"] }, title: { type: "string" }, body: { type: "string" }, items: { type: "array", items: { type: "string" } }, to: { type: "string" }, text: { type: "string" }, handoff: { type: "boolean" }, path: { type: "string" } }, required: ["action"] } }];
}

const tools = variant === "verbose" ? verboseTools() : variant === "single" ? singleTools() : terseTools();

const server = new Server({ name: "console", version: "0.0.1" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (LOG) fs.appendFileSync(LOG, JSON.stringify({ t: Date.now(), name: req.params.name, args: req.params.arguments }) + "\n");
  return { content: [{ type: "text", text: "ok" }] };
});
await server.connect(new StdioServerTransport());

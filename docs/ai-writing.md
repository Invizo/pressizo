# AI writing help

Somebody whose role may connect AI providers connects an API key for Claude (Anthropic), ChatGPT (OpenAI), DeepSeek, GLM (Z.ai), Command Code or OpenRouter, for the team or only for themselves (see "Whose key"). Apart from Autopilot (below), the Studio sends text only when the person presses Send in the writing help, "Send and draft" or "Write the text from this outline" on an idea in the plan, "Find ideas" on the plan, "Make picture" for a cover, or a message to the assistant. Except in the assistant, which reads what it needs by itself (below), it shows the exact text and instruction first. A writing skill chosen on the idea is part of that instruction. Outside Autopilot, an answer is never saved, scheduled or posted by itself.

## Provider calls (confirmed against the official reference, task 6.1)

Read from the OpenAI developer documentation while building this change:

- Create a response: `POST {OPENAI_API_URL}/responses`, so `https://api.openai.com/v1/responses` by default. Source: https://developers.openai.com/api/reference/resources/responses/methods/create and the curl example in https://developers.openai.com/api/docs/guides/text. Headers `Authorization: Bearer <key>` and `Content-Type: application/json`. Body used: `model` (string), `input` (string), `instructions` (top-level string, takes priority over `input`), `store: false`.
- Reading the answer: the `output` array can hold several items (reasoning, tool calls, message). Take items with `"type": "message"`, then their content parts with `"type": "output_text"`, and join each part's `text`. The `output_text` convenience property exists only in the SDKs, not in the raw JSON.
- List models: `GET {OPENAI_API_URL}/models`, same bearer header, answer `{ "object": "list", "data": [{ "id", "object": "model", "created", "owned_by" }] }`. Source: https://developers.openai.com/api/reference/resources/models/methods/list.

Not verified, so not relied on: the page text read for the create call did not show the definitions of `max_output_tokens` and the error body shape (the reference page is very long and was only partly read), and `store` was seen only in notes. The code therefore sends no `max_output_tokens` (the input length is capped on our side instead), reads errors defensively (`error.message`, `error.code`, HTTP status) and treats `store: false` as a best-effort privacy request. No model id or base URL is fixed in code: the model comes from the setting `ai.model` or `AI_MODEL`, the base URL from `OPENAI_API_URL`.

## The other providers (read from their documentation, 2026-12-24)

All send `Authorization: Bearer <key>` and answer 401 for a wrong key. Code: `packages/core/src/ai/providers.ts`.

| Provider     | Suggestion call                                      | Key check            | Model list             | Source                                                        |
| ------------ | ---------------------------------------------------- | -------------------- | ---------------------- | ------------------------------------------------------------- |
| Claude       | `POST /messages`, header `anthropic-version`         | `GET /models`        | `GET /models`          | https://platform.claude.com/docs/en/api/overview              |
| DeepSeek     | `POST /chat/completions`                             | `GET /models`        | `GET /models`          | https://api-docs.deepseek.com/api/create-chat-completion      |
| GLM          | `POST /chat/completions`                             | a call with no model | none documented        | https://docs.z.ai/api-reference/llm/chat-completion           |
| Command Code | `POST /chat/completions`, `/messages` for `claude-*` | a call with no model | `GET /models` (public) | https://commandcode.ai/docs/provider-api                      |
| OpenRouter   | `POST /chat/completions`                             | `GET /key`           | `GET /models/user`     | https://openrouter.ai/docs/api/reference/errors-and-debugging |

GLM and Command Code answer 401 before they look at the model, so the check asks for a model that does not exist; any other refusal of that call counts as an accepted key. Not verified with real keys.

## The chat and its stream (read from their documentation, 2026-12-25)

Draft, Rewrite and Shorten open a chat for one field. `POST /api/ai/suggest` takes the action, the text, the first instruction and `turns`: each answer so far with what the person asked next, at most 20 of them and 60,000 characters. Nothing of the chat is stored; it is gone when the page is left.

With `stream: true` the answer has status 200 and one JSON object per line: `{"text"}` for each piece, then `{"done": true}` or `{"error", "message"}`. An empty line every 15 seconds keeps proxies from closing the connection. Whatever goes wrong before the text is sent is an ordinary answer with its own status. Stop, or leaving the page, ends the call to the provider as well. "Draft with AI" on the plan asks without `stream`, because it needs the whole answer to fill the title, the description and the text.

## The assistant (read from their documentation, 2026-12-28)

The assistant answers questions about the Studio and prepares changes in it, with the key the member writes with (see "Whose key"). Code: `packages/api/src/assistant/` (the turn, the card, the routes), `packages/core/src/assistant/` (what is stored), `converse` in `packages/core/src/ai/`, and `apps/web/src/components/assistant/`.

- The provider gets the instruction, the operations the member may use, this chat, the address of the open page, and everything the assistant reads in the Studio to answer. The menu of the models and an empty chat say so and name the provider. That can be a doc the member keeps for themselves and, for somebody who manages the team, names and email addresses of members.
- It can do what the member can do with a button on the pages, with the member's permissions: posts, plan, files and docs, and also the member's own settings, the team and roles, the settings of the workspace, connected programs, GitHub, backups and Autopilot. Connected tools have only the first four (`only: "assistant"` in `packages/api/src/operations/`).
- Not in the chat, because it would leave a secret there or happens at another company: passwords, a new email address, AI keys, connecting a social account, the GitHub App, a storage for backups, a new website key or access token, the address of a connection or of a client's page. `packages/api/src/testing/places.ts` has the whole list with the reasons, and `apps/web/src/lib/assistant-covers.test.ts` fails when a new button is in neither list.
- Providers take a limited number of tools (128 at OpenAI), and the list has to stay the same for a whole chat. So what is asked for often is a tool of its own, and the rest stands behind `more_tools`, which shows the tools of an area, and `use_tool`, which uses one (`packages/api/src/assistant/more.ts`).
- A card says what a change is about in words the Studio reads itself: people, roles and apps by name, the value from before, and a line when the public sees the result, when it is hard to undo, or when it changes who can use the Studio.
- `POST /api/assistant/messages` answers with one JSON object per line: `chat`, `text`, `step` (something was read), `changes` (cards to decide), and at the end `done` or `error`. `POST /api/assistant/changes` applies or discards.
- An answer takes at most 12 rounds of asking and reading, with 20 calls each; a longer one stops and offers "Go on". One result is cut after 60,000 characters. The limit of 20 requests a minute is shared with the writing help.
- A chat can go on for as long as the person likes. When more than 200,000 characters would go to the model, the older part is shortened to 100,000 in all (`packages/api/src/assistant/shorten.ts`): first what tools returned, then long messages, and only then the oldest messages are left out. The person's last message stays whole, and the model is told what is missing so that it reads it again. The panel still shows everything. Only at 5,000,000 stored characters is a chat full.
- A message takes up to 6 files (`files`: `{"id"}` of something in Files, or `{"name", "text"}`), texts together up to 60,000 characters. A picture goes to the provider as a JPEG of at most 1300 px, the newest 6 of a chat with every request: `image` for Claude, `input_image` for OpenAI, `image_url` for the others. A video is only named. A model that refuses pictures is asked again without them and told that it cannot see them.
- Chats are stored for their member alone and deleted 90 days after the last message.

| Provider      | Tool call and result                        | What has to go back unchanged                           |
| ------------- | ------------------------------------------- | ------------------------------------------------------- |
| Claude        | `tool_use`, `tool_result`                   | thinking blocks, as long as nothing before them changed |
| OpenAI        | `function_call`, `function_call_output`     | the reasoning items                                     |
| DeepSeek, GLM | `tool_calls`, `role: "tool"`                | `reasoning_content`                                     |
| OpenRouter    | `tool_calls`, `role: "tool"`                | `reasoning_details`, in their order                     |
| Command Code  | as OpenAI chat, or as Claude for `claude-*` | the same; one session id for a chat in a header         |

When a member goes on with another provider or model, the reasoning of the one before is left out. Not every model can use tools; its refusal is shown in the chat. Not verified with real keys.

In the mock a model with "blind" in its name refuses pictures, and the message decides what the model does: a line `use <tool> <json>` calls a tool, `then` starts the next round, and `$id` and `$revision` stand for those of the last result.

## Ideas and outlines on the plan

Three actions of the same `POST /api/ai/suggest`, with the same permission, limits and key. Instructions: `packages/core/src/ai/instructions.ts`. Reading the answers: `packages/core/src/plan/outline.ts`.

| Action           | Asked from                                      | The answer becomes                                      |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------- |
| `idea_list`      | "Suggest ideas" on the plan, with a theme       | a list to tick; only ticked ideas are saved, one by one |
| `blog_outline`   | "Draft an outline" on an idea for a blog post   | headings with a note each, to change before any text    |
| `social_outline` | "Draft an outline" on an idea for a social post | the same, shorter                                       |

An outline kept for later is part of the idea's own text, below the line `**Outline**`, and counts toward the 2,000 characters an idea can hold. Stop ends the request and keeps nothing.

## Autopilot

A member switches Autopilot on for an app under Content plan, Autopilot. From then on the worker sends planned ideas to the AI with the key of the member who saved the settings last, without anybody pressing Send. Code: `packages/networks/src/autopilot/` and `apps/worker/src/jobs/autopilot.ts`.

- Every minute the worker looks for ideas that are due: planned, not past, for social posts, and at most the chosen number of days (1 to 14) before their day. It writes them one after the other.
- Before the AI is asked, the worker checks the member's permissions, the accounts, the key, the model and that a posting time is free. A text that is too long for a network is shortened once.
- The post takes the first free posting time of the planned day (or month) and waits for approval. "It goes out without approval" needs the permission "Schedule without approval" for the member who saves it, and the post still waits when the idea was last changed by someone without that permission.
- Whatever goes wrong, nothing is published. The idea shows the reason, and its author and the member behind the settings get a notice. A failed idea is tried again only when somebody presses Try again, changes the idea or saves the settings.
- It writes text only. Instagram, YouTube and every other network that needs a picture or video cannot be chosen, and blog posts are not written.

| Provider     | Pieces                                             | End                                                          | Source                                                                   |
| ------------ | -------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| OpenAI       | `response.output_text.delta`                       | `response.completed`, `.incomplete`, `.failed` or `error`    | https://developers.openai.com/api/docs/guides/streaming-responses        |
| Claude       | `content_block_delta` with `text_delta`            | `message_delta.stop_reason`, or `error`; `ping` is skipped   | https://platform.claude.com/docs/en/build-with-claude/streaming          |
| DeepSeek     | `choices[0].delta.content`                         | `[DONE]`; `reasoning_content` and `: keep-alive` are skipped | https://api-docs.deepseek.com/api/create-chat-completion                 |
| GLM          | `choices[0].delta.content`                         | `finish_reason` names a failure                              | https://docs.z.ai/guides/capabilities/streaming                          |
| OpenRouter   | `choices[0].delta.content`                         | `[DONE]`, or a piece with `error`; comment lines are skipped | https://openrouter.ai/docs/api/reference/streaming                       |
| Command Code | as OpenAI chat, or as Claude for `claude-*` models | the same                                                     | not documented; assumed from the two formats its addresses are named for |

An OpenAI account may be allowed to use a model but not to stream it. That refusal names the field `stream`, and the Studio then asks once more without it, so the answer comes in one piece. No stream was verified with a real key.

## Cover pictures (read from their documentation, 2026-12-25)

"Make with AI" in the blog editor asks for one picture. Code: `packages/core/src/ai/images.ts` (the calls), `cover.ts` (the route), `cover-prompt.ts` (the text that is sent and shown).

| Provider   | Call                       | Asked for                                                           | Picture in the answer | Model list                              | Source                                                                         |
| ---------- | -------------------------- | ------------------------------------------------------------------- | --------------------- | --------------------------------------- | ------------------------------------------------------------------------------ |
| OpenAI     | `POST /images/generations` | `size` 1536x864, `quality` medium, `output_format` jpeg             | `data[0].b64_json`    | `GET /models`, ids with "image" in them | https://developers.openai.com/api/reference/resources/images/methods/generate/ |
| OpenRouter | `POST /images`             | `aspect_ratio` 16:9, nothing else, since models refuse other fields | `data[0].b64_json`    | `GET /images/models`                    | https://openrouter.ai/docs/guides/overview/multimodal/image-generation         |

Whatever size comes back is cut to 1600 by 900 and saved as a JPEG under 1 MB. An SVG or GIF is refused. Z.ai has `POST /images/generations` too, but answers with a link instead of the picture, so it is not offered.

OpenAI may ask an account to verify its organisation before it can use picture models; the Studio then says that the provider does not allow this for the key. Not verified with real keys.

## Whose key

Code: `packages/core/src/ai/connection.ts` (`usableKeys`, `aiUse`, `mayConnectAi`).

1. A person with a key of their own writes with it.
2. Everybody else writes with one that is shared (`ai_keys.shared`), when its person is active and their role has `ai.connect`. An Owner's comes first, then the one chosen last.

The two are never mixed: with a key of your own you do not see the providers of the team. `ai.use` is for using, `ai.connect` for connecting, sharing and choosing the model. Somebody whose role lost `ai.connect` keeps the key they had and can remove it. Sharing is `POST /api/ai/connection/share` with `{ provider, shared }`, for one's own keys only. Nobody but its person sees any part of a key.

## Settings

| Setting          | Where                                    | Default                     |
| ---------------- | ---------------------------------------- | --------------------------- |
| `OPENAI_API_URL` | environment                              | `https://api.openai.com/v1` |
| `AI_MODEL`       | environment, OpenAI's model for everyone | none                        |

The model for writing is chosen by the person the key belongs to. It stands in `ai_keys.model` next to the key and is changed with `POST /api/ai/model`; `GET /api/ai/model?provider=` lists the models of that provider with the person's own key. Whoever writes with the team's key gets the stored model and has no menu. The settings `ai.model` and `ai.model.<provider>` are from the time an Owner chose it for everyone. Migration 0019 copied them to each person's keys, and nothing reads them any more.

The models for cover pictures are the settings `ai.image_model.openai` and `ai.image_model.openrouter`, chosen by an Owner on the Settings page through `/api/ai/picture-model`. `AI_MODEL` does not touch them.

The other providers use the addresses `ANTHROPIC_API_URL`, `DEEPSEEK_API_URL`, `ZAI_API_URL`, `COMMANDCODE_API_URL` and `OPENROUTER_API_URL`.

Without a model Send is off, and the chat says to choose one.

After a key is saved, Settings shows it as dots and its last four characters, to its own person only. A key under 20 characters shows as dots alone.

## Mock

`tools/mock-servers` serves `GET /openai/v1/models` and `POST /openai/v1/responses`. The key picks the case: any `sk-mock-...` key is accepted, `sk-mock-slow` answers after 4 s and stops for that long after the first word of a stream, `sk-mock-breaks` ends a stream with an error after its first word, `sk-mock-ratelimit` answers 429, other keys answer 401. In `compose.test.yaml`, `OPENAI_API_URL=http://mocks:4010/openai/v1`.

Pictures: `POST /openai/v1/images/generations` and `POST /openrouter/api/v1/images` answer with a small PNG. `sk-mock-blocked` makes OpenAI refuse it, and the OpenRouter model `mock/vector` answers with an SVG.

Each other provider has a mock of the same kind under `tools/mock-servers/src/ai/`, with `sk-mock-nocredit`, `sk-mock-noplan` and the model `missing-model` for the other failures.

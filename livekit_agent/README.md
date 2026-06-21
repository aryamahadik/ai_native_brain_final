# Atmos meeting transcription agent (LiveKit)

This worker auto-joins every Atmos meeting room, transcribes it live, and POSTs the transcript back to the
app. The app then routes it to the linked **initiative** (private to attendees) or to **Pages › Transcripts**.

It's separate from the main app and deploys to **LiveKit Cloud** (or runs as your own worker).

## 1. Env (set on the agent, not the app)

```
LIVEKIT_URL=wss://<your-project>.livekit.cloud
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
DEEPGRAM_API_KEY=...                  # or another STT plugin's key (edit agent.py + requirements.txt)
ATMOS_BACKEND_URL=https://<your-app-domain>     # must be reachable from LiveKit Cloud
MEETING_AGENT_TOKEN=<same value as the app's MEETING_AGENT_TOKEN>
```

## 2. Run locally (test)

```
cd livekit_agent
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python agent.py dev          # connects to your LiveKit project and waits for rooms
```

Start a meeting in the app → the agent joins, transcribes, and on meeting end posts the transcript.

## 3. Deploy to LiveKit Cloud (the CLI flow)

```
brew install livekit-cli          # 1. install the CLI
lk cloud auth                     # 2. authenticate to your LiveKit Cloud project
lk agent create                   # 3. create a deployable agent (point it at this dir)
lk agent deploy                   # 4. deploy; subsequent updates: lk agent deploy
```

The agent is auto-dispatched into rooms in your project (room names start with `mtg_`). No app changes
needed — once deployed with the env above, transcripts start flowing.

## How routing works

- Room name = `mtg_<workspace_db>__<event_id>` → the app POST handler (`/api/meetings/transcript`,
  authenticated by `X-Agent-Token`) decodes the workspace + event with no lookup.
- If the meeting has a linked initiative → the transcript attaches there with `visibility:"restricted"`
  and `audience = the attendees`, so only people who were in the meeting can see it.
- If not → it lands in Pages › Transcripts and no initiative is touched.

## Notes / requirements

- **STT provider:** Deepgram is the default; switch by editing the one `stt=` line in `agent.py` and the
  matching `livekit-plugins-*` line in `requirements.txt`.
- **Transcripts require audio** — the agent only captures what's spoken while it's in the room.
- The agent posts **once on meeting end**; the ingest endpoint is idempotent (it won't double-attach).
- Versions in `requirements.txt` are ranges — pin exact versions before a production deploy, as the
  `livekit-agents` event API (`user_input_transcribed`) can change between majors.

# Transcription

| Field | Value |
|---|---|
| Version | 0.25.0 |
| Status | Living |
| Date | 2026-12-26 |
| Parent Spec | [AppServer Protocol](appserver-protocol.md) |

AppServer turns recorded speech into text through a configured model provider. A client captures the
audio and presents the result. AppServer owns the provider credentials and the provider's speech
protocol, so every client uses the same methods and none of them receives a provider token.

Transcription is independent of threads. It creates no thread, turn, or item, and its text reaches the
model only when the user submits it.

## Methods

The methods are available when `capabilities.transcription` is advertised. All of them have connection scope.

| Method | Kind | Behavior |
|---|---|---|
| `transcription/create` | request | Transcribes one complete recording and returns `text` |
| `transcription/stream/start` | request | Opens a live transcription and returns `streamId` |
| `transcription/stream/append` | client notification | Adds the next audio of a stream |
| `transcription/stream/finish` | request | Ends the audio of a stream and returns the final `text` |
| `transcription/stream/cancel` | request | Drops a stream and its result |
| `transcription/stream/updated` | server notification | Carries `streamId` and the whole live `text` so far |
| `transcription/stream/stopRequested` | server notification | Asks the client to stop recording and finish the stream |

Provider discovery uses `provider/list`. A provider that can transcribe reports
`supportsTranscription: true`: one signed in through ChatGPT, or one that uses an API key with the
official OpenAI or Google Gemini endpoint. `isAuthenticated` tells whether a provider with a sign-in can
transcribe now, and `hasApiKey` tells it for one with an API key. Compatible third-party endpoints, model backends, and
providers managed by a remote [model service](../architecture/model-service.md) never support
transcription. AppServer chooses the speech model
([OpenAI](../architecture/model-runtime.md#openai-speech-requests),
[Gemini](../architecture/model-runtime.md#gemini-speech-requests)).

## Choosing the provider and account

`transcription/create` and `transcription/stream/start` require `providerId`. The client names the
provider because speech is a preference of the person at that device, and AppServer never picks a paid
provider on its own. A client uses a provider that bills an API key only after the user chose it for
speech. AppServer never retries with a different provider.

Both methods accept an optional `accountId`, as reported by `provider/auth/status`. When it is present and
the provider is signed in to another account, the request fails with `authRequired` before any audio is
sent. A client repeating a failed recording passes the account that recorded it, so speech captured under
one account never reaches another. A provider with an API key has no account, so `accountId` does not
apply to it.

A stream keeps the account it started with. Signing out of or changing that account ends the stream with
`authRequired`.

## Language

Both methods accept an optional `language`, a BCP-47 tag such as `zh-Hans`. A client sends its best guess of
what the user speaks: its display language, or, when that is English, the first language other than English
among the user's system languages, because many people use an English interface and speak another language.
It is a hint: the provider still detects the spoken language, and speech in another language is transcribed
in that language. A provider that needs no hint ignores it.

## Whole recordings

`transcription/create` takes `data`, the Base64 recording, and `mimeType`, which is `audio/wav` or
`audio/webm`. A decoded recording is at most 10,000,000 bytes, which keeps the message inside the
transport limit.

An empty `text` is a successful result for a recording without speech. Closing the connection cancels the
request to the provider.

## Live streams

`transcription/stream/start` takes `sampleRate`, from 8,000 to 192,000 Hz. Audio is mono PCM16 in little-endian order
at that rate. The method returns as soon as AppServer has admitted the stream. AppServer holds the audio
received while the provider connects and then sends it in order, so a client can record from the first
moment.

`transcription/stream/append` carries `streamId` and `data`, the Base64 samples. It is a notification
because audio arrives many times per second and no single frame needs an answer. AppServer handles frames
in arrival order, and it handles every frame sent before `transcription/stream/finish` before it ends the
audio. It ignores frames for an unknown, finished, or cancelled stream, and frames beyond five minutes of audio.

`transcription/stream/updated` replaces the previous live text. Providers revise recent words, so the text
can change anywhere and is not a delta. AppServer sends no update after it answers the finish request.

`transcription/stream/stopRequested` reports that the provider wants no more audio. The stream remains
open until the client finishes or cancels it.

`transcription/stream/finish` waits for the provider's final result. The returned text contains only text
the provider confirmed as final. A provider failure during recording is reported here, because the client
decides then whether to repeat the recording through `transcription/create`.

A connection holds at most two streams. A stream ends when it is finished, cancelled, or its connection
closes. AppServer keeps stream audio in memory only until it is sent to the provider, never stores it, and
cannot resume a stream on another connection. The client keeps its own recording when it wants to retry.

## Failures

Provider failures use error code `-32109`. `error.data.code` names the case:

| Code | Meaning |
|---|---|
| `authRequired` | The provider is signed out or has no API key, rejected the API key or the sign-in after one refresh, or is signed in to another account |
| `usageLimit` | The provider's usage limit, rate limit, or credit is used up |
| `networkError` | The provider could not be reached, closed the connection, or did not answer in time |
| `transcriptionFailed` | The provider answered with any other failure |
| `notSupported` | The provider cannot transcribe |

Malformed audio, an unknown `providerId` or `streamId`, and a third stream fail with the standard
invalid-params or invalid-request errors.

Audio and transcript text never enter logs, telemetry, traces, or error messages. Logs identify a request
by stream id, provider id, and error code.

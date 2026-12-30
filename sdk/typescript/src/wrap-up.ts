const RECAP_CHARS = 300;
const ASK_CHARS = 100;
const LABEL_CHARS = 24;
const MAX_ACTIONS = 2;

export const WRAP_UP_TOOL = { name: "WrapUp", namespace: "desktop_conversation" } as const;

export const WRAP_UP_FUNCTION = {
  type: "function" as const,
  name: WRAP_UP_TOOL.name,
  description: `Fill the next-step box the user sees when this turn ends: a two-or-three-sentence recap and, when this turn leaves the user a decision to make or a step to take, one question and buttons that answer it. A turn with nothing pending ends with the recap alone, and no box is shown. Call it once in every turn in which you changed files, ran commands, or completed multi-step work, when this turn's work is done and before your closing message. Skip it for short answers, pure conversation, or a brief read-and-explain turn. A reply that names a follow-up is not brief: ask or propose it, and call this.
Your closing message is ordinary text right after this call, the last thing you say this turn: your answer to the user in full, which the recap never replaces. The result says whether the box shows your question: ask in the message only a question it does not show.
recap and ask are said to the user, in the second person. A button's label is the user's words back to you.`,
  inputSchema: {
    type: "object",
    properties: {
      recap: {
        type: "string",
        description: `Two or three short sentences to the user (about ${RECAP_CHARS} characters): what is now true or changed, then where it stands, including what is not done or not verified.`,
      },
      ask: {
        type: "string",
        description: `The one question, in one short sentence (about ${ASK_CHARS} characters), when the next move is the user's call — a choice, a go-ahead (to act here on what this turn found, say), an approval: the decision alone, with no reason or recommendation and without listing the options the buttons give. Omit it, and actions, when nothing waits on the user.`,
      },
      actions: {
        type: "array",
        description: `1–${MAX_ACTIONS} buttons, recommendation first. They are answers to your ask: the first accepts your recommendation, and another is there only when it is a realistic alternative the user might pick instead. When blocked is true, they are the most likely answers to your question. Never repeat an offer the user passed over, unless what it acts on has changed since or they bring it up.`,
        items: {
          type: "object",
          properties: {
            label: {
              type: "string",
              description: `The button text, 1–3 words (${LABEL_CHARS} characters): a button, not a sentence. A click sends it to you as the user's answer.`,
            },
          },
          required: ["label"],
          additionalProperties: false,
        },
      },
      blocked: {
        type: "boolean",
        description: "true when your work stops here until the user answers (the chat shows as waiting on them). Omit it when the answer can wait.",
      },
    },
    required: ["recap"],
    additionalProperties: false,
  },
  deferLoading: false,
};

export interface WrapUpQuestion {
  ask: string;
  actions: string[];
  blocked: boolean;
}

export interface WrapUpCall {
  recap: string;
  question?: WrapUpQuestion;
}

export type WrapUpResult =
  | { success: true; contentItems: { type: "text"; text: string }[]; structuredContent: { shown: boolean } }
  | { success: false; errorCode: string; errorMessage: string };

export function readWrapUpCall(args: unknown, structuredContent: unknown): WrapUpCall {
  const { recap, question } = read(args);
  const shown = field(structuredContent, "shown") === true;
  return { recap, ...(shown && question ? { question } : {}) };
}

export function answerWrapUp(args: unknown): { result: WrapUpResult; question: WrapUpQuestion | null } {
  const { recap, ask, labels, question } = read(args);
  if (!recap) {
    return {
      result: {
        success: false,
        errorCode: "InvalidArguments",
        errorMessage: "recap is required: what is now true or changed and where it stands, said to the user in two or three sentences.",
      },
      question: null,
    };
  }

  const advice: string[] = [];
  if (Boolean(ask) !== labels.length > 0) {
    advice.push("The box drew no buttons: it needs ask and at least one entry in actions. When nothing is left for the user, the recap alone is the whole call.");
  }
  if (recap.length > RECAP_CHARS) advice.push(`recap is two or three sentences (about ${RECAP_CHARS} characters). This one ran ${recap.length}.`);
  if (ask.length > ASK_CHARS) advice.push(`ask is the decision alone, in one short sentence (about ${ASK_CHARS} characters). This one ran ${ask.length}.`);
  if (labels.length > MAX_ACTIONS) advice.push(`actions is 1–${MAX_ACTIONS} buttons. Only the first ${MAX_ACTIONS} were shown.`);
  const long = labels.find((label) => label.length > LABEL_CHARS);
  if (long) advice.push(`A reply label is a button, 1–3 words (${LABEL_CHARS} characters). "${long}" is too long.`);

  const text = question
    ? "Shown in the next-step box. Write your closing message now, in full, as the last thing you say this turn. The box asks your question, so do not ask it again."
    : "Nothing is pending, so no box is shown. Write your closing message now, in full, as the last thing you say this turn.";
  const full = advice.length === 0
    ? text
    : `${text}\nDo not call WrapUp again this turn. The advice below is for your next call:\n${advice.map((line) => `- ${line}`).join("\n")}`;
  return {
    result: { success: true, contentItems: [{ type: "text", text: full }], structuredContent: { shown: question !== null } },
    question,
  };
}

function read(args: unknown): { recap: string; ask: string; labels: string[]; question: WrapUpQuestion | null } {
  const ask = text(field(args, "ask"));
  const actions = field(args, "actions");
  const labels = (Array.isArray(actions) ? actions : []).map((action) => text(field(action, "label"))).filter(Boolean);
  return {
    recap: text(field(args, "recap")),
    ask,
    labels,
    question: ask && labels.length > 0
      ? { ask, actions: labels.slice(0, MAX_ACTIONS), blocked: field(args, "blocked") === true }
      : null,
  };
}

function field(value: unknown, name: string): unknown {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

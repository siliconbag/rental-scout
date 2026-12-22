import { readFile } from "node:fs/promises";
import { z } from "zod/v4";
import { json, post } from "./http.ts";
import type { Config } from "../lib/model.ts";
export async function ask(
  role:
    | "reply-writer"
    | "reply-reviewer"
    | "translator"
    | "negotiator"
    | "inspector",
  context: unknown,
  c: Config,
  images: Buffer[] = [],
) {
  const {
    SCOUT_AI_URL: base,
    SCOUT_MODEL: model,
    SCOUT_AI_KEY: key,
  } = process.env;
  if (!base || !model) throw Error("AI disabled");
  const prompt = await readFile("agents/" + role + ".md", "utf8");
  const text = JSON.stringify({
    outputLanguage: c.language,
    agentLanguage: c.agentLanguage,
    context,
  });
  const content = images.length
    ? [
        { type: "text", text },
        ...images.map((i) => ({
          type: "image_url",
          image_url: { url: "data:image/jpeg;base64," + i.toString("base64") },
        })),
      ]
    : text;
  const data = await json(
    base.replace(/\/$/, "") + "/chat/completions",
    post(
      {
        model,
        messages: [
          { role: "system", content: prompt },
          { role: "user", content },
        ],
      },
      key ? { Authorization: "Bearer " + key } : {},
    ),
  );
  return z
    .string()
    .trim()
    .min(1)
    .max(10000)
    .parse(data.choices[0].message.content);
}

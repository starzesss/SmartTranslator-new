const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

const modeInstructions: Record<string, string> = {
  literal:
    "Translate word-by-word as literally as possible, keeping the original sentence structure even if it sounds unnatural in Thai.",
  natural:
    "Translate into smooth, natural-sounding Thai that a native speaker would use. Prioritize readability and fluency.",
  "context-aware":
    "Translate with full understanding of context, idioms, slang, and implied meaning. Adapt the translation so it conveys the same feeling and intent, not just the literal words.",
};

const toneInstructions: Record<string, string> = {
  formal:
    "Use formal, polite Thai. Use polite particles (ครับ/ค่ะ where appropriate). Suitable for academic or professional contexts.",
  casual:
    "Use everyday conversational Thai. Keep the tone relaxed and friendly.",
  genz:
    "Use current Thai internet and Gen Z language where appropriate, while keeping the meaning clear.",
};

const responseTool = [
  {
    type: "function",
    function: {
      name: "return_translation",
      description: "Return the Thai translation and word-by-word breakdown.",
      parameters: {
        type: "object",
        properties: {
          translation: {
            type: "string",
            description: "The Thai translation",
          },
          corrected_english: {
            type: "string",
            description: "Corrected English, only when grammar correction was requested",
          },
          breakdown: {
            type: "array",
            items: {
              type: "object",
              properties: {
                english: { type: "string" },
                thai: { type: "string" },
                part_of_speech: { type: "string" },
                explanation: { type: "string" },
              },
              required: ["english", "thai", "part_of_speech", "explanation"],
              additionalProperties: false,
            },
          },
        },
        required: ["translation", "breakdown"],
        additionalProperties: false,
      },
    },
  },
];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    const text =
      typeof body.text === "string" ? body.text.trim() : "";
    const mode =
      typeof body.mode === "string" ? body.mode : "natural";
    const tone =
      typeof body.tone === "string" ? body.tone : "casual";
    const grammarFix = body.grammarFix === true;

    if (!text) {
      return jsonResponse({ error: "Text is required." }, 400);
    }

    if (text.length > 10000) {
      return jsonResponse(
        { error: "Text is too long. Please keep it under 10,000 characters." },
        400,
      );
    }

    const gatewayUrl = Deno.env.get("AI_GATEWAY_URL")?.trim();
    const apiKey = Deno.env.get("AI_API_KEY")?.trim();

    if (!gatewayUrl || !apiKey) {
      console.error("Missing AI Gateway Edge Function secrets.");
      return jsonResponse(
        {
          error:
            "AI Gateway is not configured. Add AI_GATEWAY_URL and AI_API_KEY in Supabase Edge Function Secrets.",
        },
        500,
      );
    }

    try {
      new URL(gatewayUrl);
    } catch {
      return jsonResponse(
        { error: "AI_GATEWAY_URL must be a valid full URL." },
        500,
      );
    }

    const systemPrompt = [
      "You are an expert English-to-Thai translator.",
      modeInstructions[mode] || modeInstructions.natural,
      toneInstructions[tone] || toneInstructions.casual,
      grammarFix
        ? "First correct grammar and spelling in the English text. Include the corrected English as corrected_english, then translate the corrected version."
        : "",
      "Return the result by calling the return_translation function. Include a word-by-word breakdown. For each item provide the English word or phrase, Thai equivalent, part of speech, and a brief explanation.",
    ].filter(Boolean).join("\n\n");

    let gatewayResponse: Response;
    try {
      gatewayResponse = await fetch(gatewayUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + apiKey,
        },
        body: JSON.stringify({
          model: "google/gemini-3-flash-preview",
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: text },
          ],
          tools: responseTool,
          tool_choice: {
            type: "function",
            function: { name: "return_translation" },
          },
        }),
      });
    } catch (error) {
      console.error("Could not reach AI Gateway:", error);
      return jsonResponse(
        {
          error:
            "Could not connect to the AI Gateway. Check AI_GATEWAY_URL and the gateway availability.",
        },
        502,
      );
    }

    const gatewayBody = await gatewayResponse.text();

    if (!gatewayResponse.ok) {
      console.error(
        "AI Gateway returned HTTP " + gatewayResponse.status + ": " +
          gatewayBody.slice(0, 1500),
      );

      if (gatewayResponse.status === 429) {
        return jsonResponse(
          { error: "AI rate limit reached. Please try again shortly." },
          429,
        );
      }

      if (gatewayResponse.status === 402) {
        return jsonResponse(
          { error: "AI credits are exhausted. Check the AI Gateway account." },
          402,
        );
      }

      if (gatewayResponse.status === 401 || gatewayResponse.status === 403) {
        return jsonResponse(
          { error: "AI Gateway rejected the API key. Check the AI_API_KEY secret." },
          502,
        );
      }

      return jsonResponse(
        {
          error:
            "AI Gateway request failed with HTTP " +
            gatewayResponse.status +
            ". Check the gateway URL, API key, model access, and provider logs.",
        },
        502,
      );
    }

    let gatewayData: any;
    try {
      gatewayData = JSON.parse(gatewayBody);
    } catch {
      console.error("AI Gateway returned non-JSON content.");
      return jsonResponse(
        { error: "AI Gateway returned an invalid response." },
        502,
      );
    }

    const toolCall =
      gatewayData?.choices?.[0]?.message?.tool_calls?.[0];
    const argumentsText = toolCall?.function?.arguments;

    if (typeof argumentsText !== "string") {
      console.error(
        "AI response did not contain the expected function call:",
        JSON.stringify(gatewayData).slice(0, 1500),
      );
      return jsonResponse(
        { error: "AI response did not contain a translation result." },
        502,
      );
    }

    let result: any;
    try {
      result = JSON.parse(argumentsText);
    } catch {
      return jsonResponse(
        { error: "AI returned an invalid translation format. Please retry." },
        502,
      );
    }

    if (typeof result.translation !== "string" || !result.translation.trim()) {
      return jsonResponse(
        { error: "AI response did not include a valid Thai translation." },
        502,
      );
    }

    const breakdown = Array.isArray(result.breakdown)
      ? result.breakdown.map((item: any) => ({
          english: String(item.english ?? ""),
          thai: String(item.thai ?? ""),
          partOfSpeech: String(item.part_of_speech ?? ""),
          explanation: String(item.explanation ?? ""),
        }))
      : [];

    return jsonResponse({
      translation: result.translation,
      correctedEnglish:
        grammarFix && typeof result.corrected_english === "string"
          ? result.corrected_english
          : undefined,
      breakdown,
    });
  } catch (error) {
    console.error("translate function error:", error);
    return jsonResponse(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unexpected translation server error.",
      },
      500,
    );
  }
});

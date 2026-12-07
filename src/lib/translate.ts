import { supabase } from "@/integrations/supabase/client";

export interface TranslateRequest {
  text: string;
  mode: "literal" | "natural" | "context-aware";
  tone: "formal" | "casual" | "genz";
  grammarFix: boolean;
}

export interface TranslateResponse {
  translation: string;
  correctedEnglish?: string;
  breakdown: {
    english: string;
    thai: string;
    partOfSpeech: string;
    explanation: string;
  }[];
}

export async function translate(
  req: TranslateRequest,
): Promise<TranslateResponse> {
  const { data, error } = await supabase.functions.invoke("translate", {
    body: req,
  });

  if (error) {
    let message = error.message || "Translation failed.";

    const context = (error as unknown as { context?: unknown }).context;

    if (context instanceof Response) {
      const responseBody = await context.clone().json().catch(() => null) as
        | { error?: string; message?: string }
        | null;
      const serverMessage = responseBody?.error || responseBody?.message;

      message = serverMessage
        ? serverMessage + " (HTTP " + context.status + ")"
        : message + " (HTTP " + context.status + ")";
    } else if (error.name === "FunctionsFetchError") {
      message =
        "Could not reach the Supabase Edge Function. Verify VITE_SUPABASE_URL, " +
        "CORS settings, and that the translate function is deployed to this project.";
    }

    throw new Error(message);
  }

  if (!data) {
    throw new Error("The translate function returned an empty response.");
  }

  return data as TranslateResponse;
}

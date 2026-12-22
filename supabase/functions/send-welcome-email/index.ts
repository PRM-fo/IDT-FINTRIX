import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://fin-trix.vercel.app",
  "http://127.0.0.1:8000",
  "http://localhost:8000",
]);

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://fin-trix.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildWelcomeHtml(displayName: string, appUrl: string): string {
  const safeName = escapeHtml(displayName);
  const safeUrl = escapeHtml(appUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Welcome to FINTRIX</title>
</head>
<body style="margin:0;padding:0;background-color:#050914;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f8fafc;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#050914;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background:linear-gradient(155deg,#0c1626,#060c18);border:1px solid #1e3a5f;border-radius:20px;padding:32px 28px;">
          <tr>
            <td align="center" style="padding-bottom:20px;">
              <div style="width:48px;height:48px;line-height:48px;border-radius:14px;background:linear-gradient(135deg,#22d3ee,#10b981);color:#020617;font-size:24px;font-weight:900;text-align:center;">F</div>
              <div style="margin-top:10px;font-size:18px;font-weight:800;letter-spacing:2px;color:#ffffff;">FINTRIX</div>
              <div style="margin-top:4px;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#34d399;font-weight:700;">Spatial Finance &amp; Live Markets AR</div>
            </td>
          </tr>
          <tr>
            <td style="font-size:22px;font-weight:800;color:#ffffff;padding-bottom:12px;">
              Welcome to FINTRIX, ${safeName}.
            </td>
          </tr>
          <tr>
            <td style="font-size:14px;line-height:1.65;color:#cbd5e1;padding-bottom:20px;">
              Your cloud wallet, spending allowances, and live portfolio are ready. Sign in anytime from the web or link the same Google account in the Fintrix Android app for real-time two-way sync.
            </td>
          </tr>
          <tr>
            <td style="background-color:#020617;border:1px solid #1e293b;border-radius:14px;padding:16px 18px;margin-bottom:20px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;line-height:1.7;color:#e2e8f0;">
                <tr><td style="padding-bottom:6px;"><strong style="color:#22d3ee;">🏬 Mall &amp; Night Street AR</strong> — Explore stores with live budget callouts and 2-step over-cap guards.</td></tr>
                <tr><td style="padding-bottom:6px;"><strong style="color:#34d399;">📈 Live Stocks &amp; Trades</strong> — Track holdings, execute Buy/Sell orders, and view fullscreen AR charts.</td></tr>
                <tr><td><strong style="color:#38bdf8;">🔄 Android Sync</strong> — Transactions and stock trades mirror automatically through Firebase.</td></tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 0 12px 0;">
              <a href="${safeUrl}" style="display:inline-block;padding:13px 28px;border-radius:12px;background:linear-gradient(90deg,#06b6d4,#10b981);color:#020617;font-size:14px;font-weight:800;text-decoration:none;">
                Launch FINTRIX →
              </a>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-top:18px;border-top:1px solid #1e293b;font-size:11px;line-height:1.5;color:#64748b;">
              You received this email because you created a FINTRIX account.<br />
              If this wasn&apos;t you, you can safely ignore this message.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ ok: false, error: "Missing Authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ ok: false, error: "Supabase env vars missing" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user?.email) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const user = userData.user;
    const toEmail = user.email;
    const displayName =
      String(user.user_metadata?.display_name ?? user.user_metadata?.full_name ?? "").trim() ||
      toEmail.split("@")[0] ||
      "Investor";

    // Check one-time flag in user_settings (RLS-scoped to the signed-in user).
    let hasWelcomeCol = false;
    const { data: settingsRow, error: settingsErr } = await supabase
      .from("user_settings")
      .select("welcome_email_sent")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!settingsErr && settingsRow) {
      hasWelcomeCol = true;
      if (settingsRow.welcome_email_sent === true) {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: "already_sent" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else if (!settingsErr) {
      hasWelcomeCol = true;
    }

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "RESEND_API_KEY secret is not configured in Supabase Edge Functions → Secrets.",
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "FINTRIX <onboarding@resend.dev>";

    let requestedOrigin = "";
    try {
      const body = await req.json();
      if (body && typeof body.origin === "string") requestedOrigin = body.origin;
    } catch (_) {
      // Optional body
    }
    const appUrl = ALLOWED_ORIGINS.has(requestedOrigin)
      ? requestedOrigin
      : "https://fin-trix.vercel.app";

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: "Welcome to FINTRIX — Your Spatial Wallet Is Ready",
        html: buildWelcomeHtml(displayName, appUrl),
      }),
    });

    const resendJson = await resendRes.json().catch(() => ({}));
    if (!resendRes.ok) {
      console.error("[send-welcome-email] Resend API error:", resendRes.status, resendJson);
      return new Response(
        JSON.stringify({
          ok: false,
          status: resendRes.status,
          error: (resendJson as { message?: string })?.message || "Resend failed to send email.",
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (hasWelcomeCol) {
      await supabase
        .from("user_settings")
        .update({ welcome_email_sent: true, updated_at: new Date().toISOString() })
        .eq("user_id", user.id);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        id: (resendJson as { id?: string })?.id ?? null,
        from: fromEmail,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[send-welcome-email] Unexpected error:", err);
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});

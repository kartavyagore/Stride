import { Resend } from "resend";

export async function sendWeeklySummaryEmail(params: {
  to: string;
  displayName: string;
  weekLabel: string;
  activityCount: number;
  distanceKm: number;
  durationFormatted: string;
}) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { sent: false, reason: "RESEND_API_KEY not configured" };
  }

  const resend = new Resend(apiKey);
  const from = process.env.RESEND_FROM_EMAIL || "STRIDE AI <noreply@stride.ai>";

  const { data, error } = await resend.emails.send({
    from,
    to: params.to,
    subject: `Your STRIDE AI Weekly Report (${params.weekLabel})`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#0B1120; color:#F8FAFC; padding:32px; border-radius:16px;">
        <h1 style="color:#EA580C; margin:0 0 8px;">STRIDE AI</h1>
        <p style="color:#94A3B8; margin:0 0 24px;">Weekly Training Report · ${params.weekLabel}</p>
        <p>Nice work, <strong>${params.displayName}</strong>. Here is your verified GPS summary:</p>
        <div style="display:grid; gap:12px; margin:24px 0; background:#141D2F; padding:20px; border-radius:12px;">
          <div><span style="color:#94A3B8;">Activities:</span> <strong>${params.activityCount}</strong></div>
          <div><span style="color:#94A3B8;">Total Distance:</span> <strong>${params.distanceKm.toFixed(2)} km</strong></div>
          <div><span style="color:#94A3B8;">Total Moving Time:</span> <strong>${params.durationFormatted}</strong></div>
        </div>
        <p style="color:#94A3B8; font-size:13px;">Open STRIDE AI Coach to get personalized next-week pacing and recovery guidance.</p>
      </div>
    `,
  });

  if (error) {
    return { sent: false, reason: error.message };
  }

  return { sent: true, id: data?.id };
}

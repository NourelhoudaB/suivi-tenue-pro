// Supabase Edge Function (optionnelle): send-daily-report
// Génère le bilan du jour via RPC `generer_rapport_jour` et l'envoie par e-mail
// via Resend (offre gratuite) si RESEND_API_KEY et email_rapport sont configurés.
// Déploiement : supabase functions deploy send-daily-report

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
    const supabase = createClient(supabaseUrl, serviceKey);

    let targetDate: string | undefined;
    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
          targetDate = body.date;
        }
      } catch {
        // corps vide accepté (appel cron 17:30)
      }
    }

    const { data: rapportId, error: rpcErr } = await supabase.rpc(
      'generer_rapport_jour',
      targetDate ? { p_date: targetDate } : {},
    );
    if (rpcErr) throw rpcErr;

    const { data: rapport } = await supabase
      .from('rapports_journaliers')
      .select('*')
      .eq('id', rapportId)
      .single();

    const { data: paramEmail } = await supabase
      .from('parametres_atelier')
      .select('valeur')
      .eq('cle', 'email_rapport')
      .maybeSingle();

    const to = paramEmail?.valeur?.trim();
    let emailSent = false;

    if (resendKey && to) {
      const r = rapport?.resume ?? {};
      const subject = `Bilan Tenue Pro – ${rapport?.date ?? ''} (${rapport?.taux_realisation ?? 0}%)`;
      const html = `
        <h2>Bilan de la journée – Tenue Pro (${rapport?.date ?? ''})</h2>
        <p><strong>Taux de réalisation :</strong> ${rapport?.taux_realisation ?? 0}% (${r.terminees ?? 0}/${r.total ?? 0} tâches)</p>
        <p><strong>Bloquées :</strong> ${r.bloquees ?? 0} · <strong>Non faites :</strong> ${r.non_faites ?? 0} · <strong>Auto-créées :</strong> ${r.auto_creees ?? 0}</p>
      `;
      const emailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Suivi Tenue Pro <onboarding@resend.dev>',
          to: [to],
          subject,
          html,
        }),
      });
      emailSent = emailRes.ok;
    }

    return new Response(
      JSON.stringify({ ok: true, rapport_id: rapportId, email_sent: emailSent }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur interne';
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});

// Supabase Edge Function: fetch-catalog
// Proxies https://tenuepro.tn/products.json (ou /collections/<handle>/products.json),
// gère la pagination complète (jusqu'à 5000 articles) + retry anti rate-limit Shopify (HTTP 429),
// et met en cache tous les articles dans `catalogue_produits`.
// Déploiement : supabase functions deploy fetch-catalog --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface ShopifyProduct {
  id: number;
  title: string;
  handle: string;
  product_type?: string;
  images?: { src: string }[];
  variants?: { price: string }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url: string, retries = 3): Promise<Response> {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (compatible; SuiviTenuePro/1.0; +https://tenuepro.tn)',
    Accept: 'application/json',
  };
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status !== 429 && res.status !== 503) return res;
    if (attempt < retries) {
      const wait = 1000 * Math.pow(2, attempt); // 1s, 2s, 4s
      await sleep(wait);
    } else {
      return res;
    }
  }
  throw new Error('Retry exhausted');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, serviceKey);

    let collection = '';
    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (typeof body?.collection === 'string') {
          collection = body.collection.trim().replace(/[^a-zA-Z0-9_-]/g, '');
        }
      } catch {
        // corps vide accepté (appel cron)
      }
    }

    const base = collection
      ? `https://tenuepro.tn/collections/${collection}/products.json`
      : 'https://tenuepro.tn/products.json';

    const all: ShopifyProduct[] = [];
    const maxPages = 20;

    for (let page = 1; page <= maxPages; page++) {
      if (page > 1) await sleep(650); // délai poli pour éviter 429 Shopify
      const url = `${base}?limit=250&page=${page}`;
      const res = await fetchWithRetry(url, 3);
      if (!res.ok) {
        if (page === 1) {
          return new Response(
            JSON.stringify({
              error: res.status === 429
                ? 'Limite de requêtes tenuepro.tn atteinte (429). Réessayez dans 1 minute.'
                : `HTTP ${res.status} depuis tenuepro.tn`,
            }),
            { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        break;
      }
      const json = await res.json();
      const batch: ShopifyProduct[] = Array.isArray(json?.products) ? json.products : [];
      if (!batch.length) break;
      all.push(...batch);
      if (batch.length < 250) break;
    }

    const nowIso = new Date().toISOString();
    const seen = new Set<string>();
    const rows = all
      .filter((p) => {
        const id = String(p.id);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((p) => ({
        id: String(p.id),
        titre: p.title,
        handle: p.handle,
        image_url: p.images?.[0]?.src ?? '',
        url: `https://tenuepro.tn/products/${p.handle}`,
        prix: p.variants?.[0]?.price ?? '',
        collection: collection || p.product_type || '',
        synced_at: nowIso,
      }));

    // Upsert par lots de 200
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const { error } = await supabase
        .from('catalogue_produits')
        .upsert(chunk, { onConflict: 'id' });
      if (error) throw error;
    }

    return new Response(
      JSON.stringify({ ok: true, count: rows.length, collection: collection || null, synced_at: nowIso }),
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

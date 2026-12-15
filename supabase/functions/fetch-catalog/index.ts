// Supabase Edge Function: fetch-catalog
// Synchronise tous les articles de https://tenuepro.tn dans `catalogue_produits`.
// 1. Tente l'endpoint Shopify JSON (/products.json ou /collections/<handle>/products.json)
// 2. Si Shopify renvoie 429 (rate-limit) ou échoue, bascule automatiquement sur le sitemap officiel
//    https://tenuepro.tn/sitemap.xml -> sitemap_products_*.xml (temps réel, sans rate-limit).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CatalogRow {
  id: string;
  titre: string;
  handle: string;
  image_url: string;
  url: string;
  prix: string;
  collection: string;
  synced_at: string;
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; SuiviTenuePro/1.0; +https://tenuepro.tn)',
  Accept: 'application/json, application/xml, text/xml',
};

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function fetchFromShopifyJson(collection: string, nowIso: string): Promise<CatalogRow[]> {
  const base = collection
    ? `https://tenuepro.tn/collections/${collection}/products.json`
    : 'https://tenuepro.tn/products.json';

  const rows: CatalogRow[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${base}?limit=250&page=${page}`, { headers: HEADERS });
    if (!res.ok) return [];
    const json = await res.json();
    const batch = Array.isArray(json?.products) ? json.products : [];
    if (!batch.length) break;
    for (const p of batch) {
      rows.push({
        id: String(p.id),
        titre: String(p.title ?? p.handle),
        handle: String(p.handle),
        image_url: String(p.images?.[0]?.src ?? ''),
        url: `https://tenuepro.tn/products/${p.handle}`,
        prix: String(p.variants?.[0]?.price ?? ''),
        collection: collection || String(p.product_type ?? ''),
        synced_at: nowIso,
      });
    }
    if (batch.length < 250) break;
  }
  return rows;
}

async function fetchFromSitemap(nowIso: string): Promise<CatalogRow[]> {
  const idxRes = await fetch('https://tenuepro.tn/sitemap.xml', { headers: HEADERS });
  if (!idxRes.ok) throw new Error(`Sitemap index HTTP ${idxRes.status}`);
  const idxXml = await idxRes.text();

  const productSitemaps: string[] = [];
  const smRegex = /<loc>(https:\/\/tenuepro\.tn\/sitemap_products_[^<]+)<\/loc>/g;
  let m: RegExpExecArray | null;
  while ((m = smRegex.exec(idxXml)) !== null) {
    productSitemaps.push(decodeXml(m[1]));
  }
  if (!productSitemaps.length) {
    productSitemaps.push('https://tenuepro.tn/sitemap_products_1.xml?from=1&to=99999999999999');
  }

  const rows: CatalogRow[] = [];
  const seen = new Set<string>();

  for (const smUrl of productSitemaps) {
    const res = await fetch(smUrl, { headers: HEADERS });
    if (!res.ok) continue;
    const xml = await res.text();

    const urlBlocks = xml.match(/<url>[\s\S]*?<\/url>/g) ?? [];
    for (const block of urlBlocks) {
      const locMatch = /<loc>(https:\/\/tenuepro\.tn\/products\/([^<]+))<\/loc>/.exec(block);
      if (!locMatch) continue;
      const url = decodeXml(locMatch[1]);
      const handle = decodeXml(locMatch[2]);
      if (seen.has(handle)) continue;
      seen.add(handle);

      const imgLoc = /<image:loc>([^<]+)<\/image:loc>/.exec(block);
      const imgTitle = /<image:title>([^<]*)<\/image:title>/.exec(block);
      const titre = imgTitle?.[1]
        ? decodeXml(imgTitle[1])
        : handle.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

      rows.push({
        id: handle,
        titre,
        handle,
        image_url: imgLoc ? decodeXml(imgLoc[1]) : '',
        url,
        prix: '',
        collection: '',
        synced_at: nowIso,
      });
    }
  }
  return rows;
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
        // corps vide accepté
      }
    }

    const nowIso = new Date().toISOString();
    let source = 'shopify_json';
    let rows = await fetchFromShopifyJson(collection, nowIso);

    if (!rows.length) {
      source = 'sitemap_xml';
      rows = await fetchFromSitemap(nowIso);
    }

    if (!rows.length) {
      return new Response(
        JSON.stringify({ error: 'Aucun article trouvé sur tenuepro.tn' }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase
        .from('catalogue_produits')
        .upsert(rows.slice(i, i + 200), { onConflict: 'handle' });
      if (error) throw error;
    }

    return new Response(
      JSON.stringify({ ok: true, count: rows.length, source, synced_at: nowIso }),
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

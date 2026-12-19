// Supabase Edge Function: fetch-catalog
// Synchronise tous les articles de https://tenuepro.tn dans `catalogue_produits`
// avec toutes les catégories (y compris « tenue pro »), toutes les couleurs et tailles.
// - Non destructif : ne supprime ni n'écrase jamais les articles manuels, prix manuels ou stocks.
// - Détecte les nouveaux articles et nouvelles couleurs (drapeau `is_new = true` + `new_colors`).
// - Signale les articles disparus du site (`statut_site = 'introuvable'`) sans les supprimer.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface FetchedProduct {
  id: string;
  titre: string;
  handle: string;
  image_url: string;
  url: string;
  prix: string;
  collection: string;
  couleurs: string[];
  couleurs_images: Record<string, string>;
  tailles: string[];
  synced_at: string;
}

interface ExistingCatalogRow {
  id: string;
  handle: string;
  titre: string;
  prix: string;
  collection: string;
  couleurs: string[] | null;
  couleurs_images: Record<string, string> | null;
  tailles: string[] | null;
  is_new: boolean | null;
  new_colors: string[] | null;
  statut_site: string | null;
  source: string | null;
  prix_manuel: boolean | null;
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; SuiviTenuePro/1.0; +https://tenuepro.tn)',
  Accept: 'application/json, application/xml, text/xml',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function uniqClean(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of values) {
    const v = raw.trim();
    if (!v || v.toLowerCase() === 'default title') continue;
    const key = v.toLowerCase();
    if (!seen.has(key)) seen.set(key, v);
  }
  return Array.from(seen.values());
}

// Extrait toutes les couleurs, leurs photos par variante et les tailles depuis options + variants Shopify
function extractColorsAndSizes(p: Record<string, unknown>): {
  couleurs: string[];
  couleurs_images: Record<string, string>;
  tailles: string[];
} {
  const options = Array.isArray(p.options) ? (p.options as { name?: string; position?: number; values?: string[] }[]) : [];
  const variants = Array.isArray(p.variants) ? (p.variants as Record<string, unknown>[]) : [];

  const colorVals: string[] = [];
  const sizeVals: string[] = [];
  const colorImages: Record<string, string> = {};

  let colorPos = -1;
  let sizePos = -1;

  for (let i = 0; i < options.length; i++) {
    const name = String(options[i]?.name ?? '').toLowerCase();
    const pos = typeof options[i]?.position === 'number' ? options[i].position! : i + 1;
    const vals = Array.isArray(options[i]?.values) ? options[i].values!.map(String) : [];

    if (/couleur|color|colour|teinte|coloris/.test(name)) {
      colorPos = pos;
      colorVals.push(...vals);
    } else if (/taille|size|pointure|dimension|format/.test(name)) {
      sizePos = pos;
      sizeVals.push(...vals);
    }
  }

  for (const v of variants) {
    if (colorPos >= 1 && colorPos <= 3) {
      const val = v[`option${colorPos}`];
      if (typeof val === 'string' && val.trim()) {
        const col = val.trim();
        colorVals.push(col);
        const feat = v.featured_image as { src?: string } | null | undefined;
        if (feat?.src && !colorImages[col]) {
          colorImages[col] = String(feat.src);
        }
      }
    }
    if (sizePos >= 1 && sizePos <= 3) {
      const val = v[`option${sizePos}`];
      if (typeof val === 'string' && val.trim()) sizeVals.push(val);
    }
  }

  return {
    couleurs: uniqClean(colorVals),
    couleurs_images: colorImages,
    tailles: uniqClean(sizeVals),
  };
}

function parseShopifyProduct(p: Record<string, unknown>, collectionName: string, nowIso: string): FetchedProduct {
  const handle = String(p.handle ?? '');
  const images = Array.isArray(p.images) ? (p.images as { src?: string }[]) : [];
  const variants = Array.isArray(p.variants) ? (p.variants as { price?: string }[]) : [];
  const { couleurs, couleurs_images, tailles } = extractColorsAndSizes(p);

  return {
    id: handle || String(p.id),
    titre: String(p.title ?? handle),
    handle,
    image_url: String(images[0]?.src ?? ''),
    url: `https://tenuepro.tn/products/${handle}`,
    prix: String(variants[0]?.price ?? ''),
    collection: collectionName || String(p.product_type ?? ''),
    couleurs,
    couleurs_images,
    tailles,
    synced_at: nowIso,
  };
}

async function fetchJsonProductsPaginated(baseUrl: string, collectionName: string, nowIso: string): Promise<FetchedProduct[]> {
  const rows: FetchedProduct[] = [];
  for (let page = 1; page <= 12; page++) {
    const res = await fetch(`${baseUrl}?limit=250&page=${page}`, { headers: HEADERS });
    if (!res.ok) break;
    const json = await res.json();
    const batch = Array.isArray(json?.products) ? json.products : [];
    if (!batch.length) break;
    for (const p of batch) {
      if (!p?.handle) continue;
      rows.push(parseShopifyProduct(p, collectionName, nowIso));
    }
    if (batch.length < 250) break;
    await sleep(300); // rythme respectueux
  }
  return rows;
}

async function fetchAllFromShopifyJson(onlyCollection: string, nowIso: string): Promise<FetchedProduct[]> {
  const byHandle = new Map<string, FetchedProduct>();

  const mergeProduct = (prod: FetchedProduct) => {
    const prev = byHandle.get(prod.handle);
    if (!prev) {
      byHandle.set(prod.handle, prod);
      return;
    }
    const cols = uniqClean([...prev.couleurs, ...prod.couleurs]);
    const sizes = uniqClean([...prev.tailles, ...prod.tailles]);
    const cats = uniqClean([
      ...prev.collection.split(',').map((s) => s.trim()),
      ...prod.collection.split(',').map((s) => s.trim()),
    ]).join(', ');
    byHandle.set(prod.handle, {
      ...prev,
      image_url: prev.image_url || prod.image_url,
      prix: prev.prix || prod.prix,
      collection: cats,
      couleurs: cols,
      couleurs_images: { ...prev.couleurs_images, ...prod.couleurs_images },
      tailles: sizes,
    });
  };

  if (onlyCollection) {
    const list = await fetchJsonProductsPaginated(
      `https://tenuepro.tn/collections/${onlyCollection}/products.json`,
      onlyCollection,
      nowIso,
    );
    list.forEach(mergeProduct);
    return Array.from(byHandle.values());
  }

  // 1. Récupérer le catalogue complet via /products.json
  const allProducts = await fetchJsonProductsPaginated('https://tenuepro.tn/products.json', '', nowIso);
  allProducts.forEach(mergeProduct);

  // 2. Récupérer toutes les collections (y compris "tenue pro") pour enrichir les catégories
  //    et capturer d'éventuels produits rattachés à une collection spécifique
  try {
    const colRes = await fetch('https://tenuepro.tn/collections.json?limit=250', { headers: HEADERS });
    if (colRes.ok) {
      const colJson = await colRes.json();
      const collections = Array.isArray(colJson?.collections) ? colJson.collections : [];
      for (const col of collections) {
        const colHandle = String(col?.handle ?? '').trim();
        const colTitle = String(col?.title ?? colHandle).trim();
        if (!colHandle || colHandle === 'all') continue;
        await sleep(250);
        const colProds = await fetchJsonProductsPaginated(
          `https://tenuepro.tn/collections/${colHandle}/products.json`,
          colTitle,
          nowIso,
        );
        colProds.forEach(mergeProduct);
      }
    }
  } catch {
    // Continuer même si /collections.json est indisponible
  }

  return Array.from(byHandle.values());
}

async function fetchFromSitemap(nowIso: string): Promise<FetchedProduct[]> {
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

  const rows: FetchedProduct[] = [];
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
        couleurs: [],
        couleurs_images: {},
        tailles: [],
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
    let fetched = await fetchAllFromShopifyJson(collection, nowIso);

    if (!fetched.length) {
      source = 'sitemap_xml';
      fetched = await fetchFromSitemap(nowIso);
    }

    if (!fetched.length) {
      return new Response(
        JSON.stringify({ error: 'Aucun article trouvé sur tenuepro.tn' }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Charger le catalogue existant pour diff non destructif
    const { data: existingData, error: exErr } = await supabase
      .from('catalogue_produits')
      .select('id, handle, titre, prix, collection, couleurs, couleurs_images, tailles, is_new, new_colors, statut_site, source, prix_manuel');
    if (exErr) throw exErr;

    const existingList = (existingData ?? []) as ExistingCatalogRow[];
    const existingByHandle = new Map<string, ExistingCatalogRow>();
    for (const row of existingList) {
      existingByHandle.set(row.handle, row);
    }

    const fetchedHandles = new Set<string>(fetched.map((f) => f.handle));
    const toUpsert: Record<string, unknown>[] = [];

    let addedCount = 0;
    let updatedCount = 0;
    let newColorsCount = 0;

    for (const item of fetched) {
      const prev = existingByHandle.get(item.handle);

      // Ne jamais écraser un article créé manuellement dans l'app
      if (prev && prev.source === 'manuel') {
        continue;
      }

      if (!prev) {
        addedCount += 1;
        toUpsert.push({
          id: item.id,
          titre: item.titre,
          handle: item.handle,
          image_url: item.image_url,
          url: item.url,
          prix: item.prix,
          collection: item.collection,
          couleurs: item.couleurs,
          couleurs_images: item.couleurs_images,
          tailles: item.tailles,
          is_new: existingList.length > 0, // Premier import initial vs nouveaux ajouts
          new_colors: [],
          statut_site: 'actif',
          source: 'site',
          prix_manuel: false,
          synced_at: nowIso,
        });
      } else {
        updatedCount += 1;
        const prevColors = Array.isArray(prev.couleurs) ? prev.couleurs : [];
        const prevSizes = Array.isArray(prev.tailles) ? prev.tailles : [];
        const prevColorKeys = new Set(prevColors.map((c) => c.toLowerCase()));
        const detectedNewColors = item.couleurs.filter((c) => !prevColorKeys.has(c.toLowerCase()));
        if (detectedNewColors.length > 0) newColorsCount += detectedNewColors.length;

        const mergedColors = uniqClean([...prevColors, ...item.couleurs]);
        const mergedSizes = uniqClean([...prevSizes, ...item.tailles]);
        const prevNewColors = Array.isArray(prev.new_colors) ? prev.new_colors : [];
        const mergedNewColors = uniqClean([...prevNewColors, ...detectedNewColors]);

        toUpsert.push({
          id: prev.id,
          titre: item.titre || prev.titre,
          handle: item.handle,
          image_url: item.image_url || '',
          url: item.url,
          // Préserver le prix si modifié manuellement ou si le site ne fournit pas de prix
          prix: prev.prix_manuel ? prev.prix : (item.prix || prev.prix),
          collection: item.collection || prev.collection,
          couleurs: mergedColors,
          couleurs_images: { ...(prev.couleurs_images ?? {}), ...item.couleurs_images },
          tailles: mergedSizes,
          is_new: Boolean(prev.is_new) || detectedNewColors.length > 0,
          new_colors: mergedNewColors,
          statut_site: 'actif',
          source: 'site',
          prix_manuel: Boolean(prev.prix_manuel),
          synced_at: nowIso,
        });
      }
    }

    for (let i = 0; i < toUpsert.length; i += 200) {
      const { error } = await supabase
        .from('catalogue_produits')
        .upsert(toUpsert.slice(i, i + 200), { onConflict: 'handle' });
      if (error) throw error;
    }

    // Marquer « Introuvable sur le site » les articles du site qui n'apparaissent plus (sync globale uniquement)
    let notFoundCount = 0;
    if (!collection) {
      const missingIds = existingList
        .filter((row) => row.source !== 'manuel' && !fetchedHandles.has(row.handle) && row.statut_site !== 'introuvable')
        .map((row) => row.id);

      if (missingIds.length > 0) {
        notFoundCount = missingIds.length;
        for (let i = 0; i < missingIds.length; i += 200) {
          const { error } = await supabase
            .from('catalogue_produits')
            .update({ statut_site: 'introuvable', synced_at: nowIso })
            .in('id', missingIds.slice(i, i + 200));
          if (error) throw error;
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        count: fetched.length,
        added: addedCount,
        updated: updatedCount,
        new_colors_count: newColorsCount,
        not_found_count: notFoundCount,
        source,
        synced_at: nowIso,
      }),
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

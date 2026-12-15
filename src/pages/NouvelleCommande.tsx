import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { todayDateStr } from '../lib/planJour';
import { Btn, Card, Input, PageTitle, Seg } from '../components/ui';
import ImagePicker, { type PickedImage } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

type TypeMarquage = 'Impression' | 'Broderie' | 'Impression + Broderie' | 'Sans marquage';

const TAILLES_RAPIDES = ['S', 'M', 'L', 'XL', '2XL', '3XL', 'T1', 'T2', 'T3', 'Standard'];
const EMPLACEMENTS = ['Cœur / Poitrine', 'Dos', 'Manche G', 'Manche D', 'Col', 'Poche'];

interface OrderLineDraft {
  taille: string;
  couleur: string;
  quantite: number;
}

export default function NouvelleCommande() {
  const qc = useQueryClient();
  const toast = useToast();

  // 1. Client & délai
  const [clientNom, setClientNom] = useState('');
  const [clientTel, setClientTel] = useState('');
  const [dateLivraison, setDateLivraison] = useState('');
  const [noteUrgence, setNoteUrgence] = useState('');
  const [ofNumero, setOfNumero] = useState('');
  const [destRole, setDestRole] = useState<'modeliste' | 'traceur'>('modeliste');

  // 2. Article & lignes quantités
  const [modeleNom, setModeleNom] = useState('');
  const [taille, setTaille] = useState('M');
  const [couleur, setCouleur] = useState('Noir');
  const [qte, setQte] = useState(5);
  const [lines, setLines] = useState<OrderLineDraft[]>([]);

  // 3. Personnalisation spécifique
  const [marquage, setMarquage] = useState<TypeMarquage>('Impression');
  const [emplacements, setEmplacements] = useState<string[]>(['Cœur / Poitrine']);
  const [texteLogo, setTexteLogo] = useState('');
  const [dimensionsLogo, setDimensionsLogo] = useState('');
  const [notesPerso, setNotesPerso] = useState('');
  const [images, setImages] = useState<PickedImage[]>([]);

  const { data: clients = [] } = useQuery({
    queryKey: ['clients', 'list'],
    queryFn: async () => {
      const { data } = await supabase.from('clients').select('id, nom, telephone').order('nom');
      return (data ?? []) as { id: string; nom: string; telephone: string | null }[];
    },
  });

  const { data: recentOrders = [] } = useQuery({
    queryKey: ['commandes', 'recentes'],
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, notes, clients(nom), commande_lignes(taille, couleur, quantite, modeles(nom))')
        .order('created_at', { ascending: false })
        .limit(8);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        date_livraison: string | null;
        notes: string | null;
        clients?: { nom: string };
        commande_lignes?: { taille: string; couleur: string; quantite: number; modeles?: { nom: string } }[];
      }[];
    },
  });

  function toggleEmplacement(emp: string) {
    setEmplacements((prev) => (prev.includes(emp) ? prev.filter((x) => x !== emp) : [...prev, emp]));
  }

  function addLine() {
    if (!taille.trim()) return;
    setLines((prev) => [...prev, { taille: taille.trim(), couleur: couleur.trim() || 'Standard', quantite: Math.max(1, qte) }]);
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (!clientNom.trim()) throw new Error('Indiquez le nom du client');
      if (!modeleNom.trim()) throw new Error('Indiquez le modèle / article');
      const finalLines = lines.length
        ? lines
        : [{ taille: taille.trim() || 'U', couleur: couleur.trim() || 'Standard', quantite: Math.max(1, qte) }];

      // 1. Client (existant ou nouveau)
      let clientId = clients.find((c) => c.nom.toLowerCase() === clientNom.trim().toLowerCase())?.id;
      if (!clientId) {
        const { data: cIns, error: cErr } = await supabase
          .from('clients')
          .insert({ nom: clientNom.trim(), telephone: clientTel.trim() || null })
          .select('id')
          .single();
        if (cErr) throw cErr;
        clientId = cIns.id;
      } else if (clientTel.trim()) {
        await supabase.from('clients').update({ telephone: clientTel.trim() }).eq('id', clientId);
      }

      // 2. Modèle (existant ou nouveau)
      const code = modeleNom
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24) || 'MOD';

      let modeleId: string;
      const { data: existingMod } = await supabase.from('modeles').select('id').eq('code', code).maybeSingle();
      if (existingMod?.id) {
        modeleId = existingMod.id;
      } else {
        const { data: mIns, error: mErr } = await supabase
          .from('modeles')
          .insert({ code, nom: modeleNom.trim() })
          .select('id')
          .single();
        if (mErr) throw mErr;
        modeleId = mIns.id;
      }

      // 3. Résumé personnalisation
      const persoParts = [
        marquage,
        marquage !== 'Sans marquage' && emplacements.length ? `Emplacement : ${emplacements.join(', ')}` : '',
        texteLogo.trim() ? `Texte/Logo : ${texteLogo.trim()}` : '',
        dimensionsLogo.trim() ? `Dim : ${dimensionsLogo.trim()}` : '',
        notesPerso.trim() ? notesPerso.trim() : '',
        noteUrgence.trim() ? `Urgence : ${noteUrgence.trim()}` : '',
      ].filter(Boolean);
      const resumePerso = persoParts.join(' · ');

      const today = todayDateStr();
      const ref = `CMD-${today.replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

      // 4. Créer la commande + lignes
      const { data: cmd, error: cmdErr } = await supabase
        .from('commandes')
        .insert({
          reference: ref,
          client_id: clientId,
          date_commande: today,
          date_livraison: dateLivraison || null,
          statut: 'a_faire',
          notes: resumePerso,
        })
        .select('id')
        .single();
      if (cmdErr) throw cmdErr;

      const { error: lErr } = await supabase.from('commande_lignes').insert(
        finalLines.map((l) => ({
          commande_id: cmd.id,
          modele_id: modeleId,
          taille: l.taille,
          couleur: l.couleur,
          quantite: l.quantite,
        })),
      );
      if (lErr) throw lErr;

      // 5. Créer la fiche initiale (Modéliste ou Traceur)
      const totalQte = finalLines.reduce((s, l) => s + l.quantite, 0);
      const couleurs = [...new Set(finalLines.map((l) => l.couleur))].join(' / ');
      const { data: tache, error: tErr } = await supabase
        .from('taches_jour')
        .insert({
          date: today,
          role_cible: destRole,
          commande_id: cmd.id,
          modele: modeleNom.trim(),
          titre: `${modeleNom.trim()} – ${clientNom.trim()}`,
          instructions: resumePerso,
          priorite: noteUrgence.trim() ? 'haute' : 'normale',
          statut: 'a_faire',
          origine: 'manuelle',
          type_travail: 'fabrication',
        })
        .select('id')
        .single();
      if (tErr) throw tErr;

      if (tache?.id) {
        const { error: detErr } = await supabase.from('tache_details').insert({
          tache_id: tache.id,
          tissu_couleur: couleurs,
          tailles: finalLines.map((l) => ({ taille: `${l.taille} (${l.couleur})`, quantite: l.quantite })),
          quantite_prevue: totalQte,
          extras: {
            client_nom: clientNom.trim(),
            client_tel: clientTel.trim(),
            commande_ref: ref,
            ...(ofNumero.trim() ? { of_numero: ofNumero.trim() } : {}),
            type_marquage: marquage,
            emplacements: emplacements.join(', '),
            texte_logo: texteLogo.trim(),
            dimensions_logo: dimensionsLogo.trim(),
            date_max: noteUrgence.trim() || (dateLivraison ? `Livraison ${dateLivraison.split('-').reverse().join('/')}` : ''),
            rque: notesPerso.trim(),
          },
        });
        if (detErr) throw detErr;
        if (images.length) {
          const { error: imgErr } = await supabase.from('task_images').insert(
            images.map((im) => ({
              tache_id: tache.id,
              commande_id: cmd.id,
              source: im.source,
              url: im.url,
              titre: im.titre,
              produit_url: im.produit_url ?? null,
            })),
          );
          if (imgErr) throw imgErr;
        }
      }

      return ref;
    },
    onSuccess: (ref) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['a_expedier'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['clients'] });
      toast(`Commande ${ref} enregistrée ✔`, 'ok');
      setClientNom('');
      setClientTel('');
      setDateLivraison('');
      setNoteUrgence('');
      setOfNumero('');
      setModeleNom('');
      setLines([]);
      setTexteLogo('');
      setDimensionsLogo('');
      setNotesPerso('');
      setImages([]);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const totalQte = lines.reduce((s, l) => s + l.quantite, 0);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Nouvelle commande</PageTitle>

      <Card className="flex flex-col gap-4">
        {/* 1. Client & délai */}
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand">1 · Client & délai</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <Input
                list="clients-datalist"
                placeholder="Nom du client *"
                value={clientNom}
                onChange={(e) => {
                  const val = e.target.value;
                  setClientNom(val);
                  const found = clients.find((c) => c.nom.toLowerCase() === val.trim().toLowerCase());
                  if (found?.telephone && !clientTel) setClientTel(found.telephone);
                }}
                className="w-full"
              />
              <datalist id="clients-datalist">
                {clients.map((c) => <option key={c.id} value={c.nom} />)}
              </datalist>
            </div>
            <Input placeholder="Téléphone client" value={clientTel} onChange={(e) => setClientTel(e.target.value)} />
            <Input type="date" value={dateLivraison} onChange={(e) => setDateLivraison(e.target.value)} title="Date livraison prévue" />
            <Input placeholder="Note délai (ex: Date max 14 déc.)" value={noteUrgence} onChange={(e) => setNoteUrgence(e.target.value)} />
            <Input placeholder="N° OF Production (optionnel)" value={ofNumero} onChange={(e) => setOfNumero(e.target.value)} />
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-gray-600">Envoyer d'abord vers :</span>
              <Seg
                value={destRole}
                onChange={setDestRole}
                options={[
                  { v: 'modeliste', label: 'Modéliste' },
                  { v: 'traceur', label: 'Traceur' },
                ]}
              />
            </div>
          </div>
        </div>

        {/* 2. Article & quantités */}
        <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand">2 · Article & quantités</h2>
          <Input
            placeholder="Modèle / Article * (ex: Hoodie MR, Veste premium…)"
            value={modeleNom}
            onChange={(e) => setModeleNom(e.target.value)}
          />

          <div className="rounded border border-gray-200 bg-surface p-2.5">
            <div className="mb-2 flex flex-wrap gap-1">
              {TAILLES_RAPIDES.map((t) => (
                <button
                  key={t} type="button" onClick={() => setTaille(t)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${taille === t ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-ink'}`}
                >{t}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input value={taille} onChange={(e) => setTaille(e.target.value)} placeholder="Taille" className="!min-h-[42px] w-20 text-xs" />
              <Input value={couleur} onChange={(e) => setCouleur(e.target.value)} placeholder="Couleur" className="!min-h-[42px] flex-1 text-xs" />
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setQte((v) => Math.max(1, v - 1))} className="h-10 w-10 rounded border bg-white font-bold">−</button>
                <input
                  type="number" min={1} value={qte}
                  onChange={(e) => setQte(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="h-10 w-14 rounded border bg-white text-center text-sm font-bold"
                />
                <button type="button" onClick={() => setQte((v) => v + 1)} className="h-10 w-10 rounded border bg-white font-bold">+</button>
              </div>
              <Btn type="button" variant="ghost" onClick={addLine} className="!min-h-[42px] text-xs">+ Ligne</Btn>
            </div>

            {lines.length > 0 && (
              <div className="mt-2 flex flex-col gap-1">
                {lines.map((l, i) => (
                  <div key={i} className="flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-xs">
                    <span><strong>{l.quantite} / {l.taille}</strong> — {l.couleur}</span>
                    <button type="button" onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))} className="font-bold text-brand">✕</button>
                  </div>
                ))}
                <div className="pt-1 text-right text-xs font-bold text-ink">Total : {totalQte} pièce(s)</div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Personnalisation spécifique */}
        <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-brand">3 · Personnalisation spécifique</h2>
          <Seg
            value={marquage}
            onChange={setMarquage}
            options={(['Impression', 'Broderie', 'Impression + Broderie', 'Sans marquage'] as TypeMarquage[]).map((m) => ({
              v: m, label: m,
            }))}
          />

          {marquage !== 'Sans marquage' && (
            <>
              <div>
                <div className="mb-1 text-xs font-semibold text-gray-600">Emplacement(s)</div>
                <div className="flex flex-wrap gap-1.5">
                  {EMPLACEMENTS.map((emp) => {
                    const active = emplacements.includes(emp);
                    return (
                      <button
                        key={emp} type="button" onClick={() => toggleEmplacement(emp)}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${active ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'}`}
                      >{active ? '✔ ' : ''}{emp}</button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <Input placeholder="Texte / Nom du logo à personnaliser" value={texteLogo} onChange={(e) => setTexteLogo(e.target.value)} />
                <Input placeholder="Dimensions / Couleurs fil (ex: Dos 25cm, Or)" value={dimensionsLogo} onChange={(e) => setDimensionsLogo(e.target.value)} />
              </div>
            </>
          )}

          <textarea
            rows={2}
            placeholder="Détails spécifiques (tissu spécial, coupe, finitions, emballage…)"
            value={notesPerso}
            onChange={(e) => setNotesPerso(e.target.value)}
            className="rounded border border-gray-300 p-2.5 text-sm"
          />

          <ImagePicker
            images={images}
            onChange={setImages}
            onSelectProductTitle={(title) => setModeleNom((prev) => prev || title)}
          />
        </div>

        <Btn disabled={submit.isPending} onClick={() => submit.mutate()} block>
          {submit.isPending ? 'Enregistrement…' : '✔ Enregistrer la commande personnalisée'}
        </Btn>
      </Card>

      {/* Dernières commandes créées */}
      {recentOrders.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Dernières commandes</h2>
          {recentOrders.map((c) => {
            const total = (c.commande_lignes ?? []).reduce((s, l) => s + l.quantite, 0);
            return (
              <Card key={c.id} className="p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{c.clients?.nom ?? 'Client'} · {c.reference}</span>
                  <span className="font-bold text-brand">{total} pcs</span>
                </div>
                {c.notes && <p className="mt-1 text-gray-600">{c.notes}</p>}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

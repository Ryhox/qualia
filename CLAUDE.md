# Projekt: Ein kleiner KI-Charakter in einer leeren Welt

> **An Claude:** Das ist das komplette Projekt-Briefing. Lies es ganz, bevor du anfängst.
> Arbeite **Phase für Phase** (siehe Roadmap ganz unten) und **starte mit Phase 1 (die 3D-Welt)**.
> Das Stil-Referenzbild liegt unter `reference/stil.png` – schau es dir genau an, es ist der Maßstab für den Look.
> Nach jeder Phase: kurz zeigen, was läuft (Dev-Server starten, Screenshot), dann auf mein OK warten.

---

## 1. Die Idee

Ich baue einen eigenen künstlichen Charakter – ein Mädchen –, das in einer fast leeren, kleinen 3D-Welt lebt.
Ich rede mit ihr über ein Textfeld. Ich bringe ihr Dinge bei, zeige ihr Objekte, erkläre ihr Konzepte, und so wächst ihre Welt mit der Zeit.

- Sie startet **ohne Weltwissen**: keine Geschichte, keine Geografie, keine Fakten über die Erde, keine vordefinierten Erinnerungen.
- Sie **entdeckt** Dinge durch mich und durch eigene Erfahrungen in ihrer Welt.
- Sie **erinnert sich** an das, was ich ihr sage und was sie erlebt hat, und bezieht sich später darauf.
- Sie **fragt nach**, wenn sie etwas nicht kennt.
- Sie kann **Schmerz** erfahren: manche Dinge in der Welt tun weh (spitz, heiß …), und sie lernt das.
- Sie redet **einfach, kindlich** – das ist gewollt und passt zum Charakter. Beispiel: *„A flower…? It's beautiful! What is it for?"*

Die Gesprächssprache mit ihr ist **Englisch** (das Modell wird auf Englisch trainiert).

## 2. Harte Regeln (nicht verhandelbar)

- **Kein vortrainiertes LLM** (kein GPT, Llama, Qwen, …) und **keine externen KI-APIs**.
- Ein **eigenes, kleines GPT-artiges Transformer-Modell**, von Grund auf trainiert (zufällig initialisierte Gewichte).
- Ihre Antworten werden **vom Modell generiert** – keine Antwort-Templates, keine Regel-Antworten, keine Auswahl aus vorgefertigten Sätzen.
- Ihr **Wissen über die Welt kommt aus ihrem Gedächtnis** (IndexedDB), nicht aus dem Modell. Das Modell kann nur Sprache.
- Alles läuft **lokal im Browser** (WebGPU, WASM als Fallback). Kein GPU-Server.
- Hosting: **Vercel, kostenlos** – also ein rein statischer Build.
- Für die *Welt* (Physik, Objekte, Schmerz-Events, Animationen) sind normale Regeln/Code völlig okay – die Regel „kein Scripting" gilt nur für das, was sie **sagt**.

## 3. Gesamtarchitektur

```
Ich tippe ──► Prompt-Builder ◄── Gedächtnis (IndexedDB)
                  ▲    ▲
                  │    └── Körperzustand (pain, fear, happy, tired, curious)
                  └─────── Welt-Engine (Objekte, Eigenschaften, Events, Tageszeit)
                  │
                  ▼
          Tokenizer (BPE, ~4096) ──► Mini-Transformer (WebGPU) ──► Text
                                                                    │
                                     Sprechblase über ihrem Kopf ◄──┘
                                     + neue Erinnerungen speichern
```

Saubere Trennung:
- **Welt-Engine** = was passiert (Simulation, deterministisch, in TS).
- **Gedächtnis** = was sie weiß und erlebt hat.
- **Modell** = wie sie es in Worte fasst.

## 4. Tech-Stack & Ordnerstruktur

- **Web:** Vite + TypeScript (strict) + Three.js (vanilla, kein React nötig). Statischer Build → Vercel.
- **Gedächtnis:** IndexedDB (über `idb` oder `Dexie`).
- **Inferenz:** zuerst `onnxruntime-web` mit WebGPU-Execution-Provider (WASM-Fallback). Später optional eigene WebGPU-Kernels.
- **Training:** Python + PyTorch, lokal auf meinem PC oder kostenlos auf Colab/Kaggle.
- **Charakter (später):** VRM-Modell über `@pixiv/three-vrm` (siehe 5.7).

```
/web
  /src
    /render      toonMaterial, outlines, postprocessing, palette
    /world       terrain, wall, water, waterfall, sky, dayCycle, grass
    /props       tree, stone, flower, … (prozedural)
    /character   placeholder, vrmLoader, animations, lookAt, movement
    /ui          inputField, speechBubble
    /engine      worldState, objects, properties, events, body
    /memory      db, store, retrieval
    /ai          tokenizer, model, promptBuilder, sampler
  /public/models   model.onnx, tokenizer.json
/training
  datagen.py  tokenizer.py  model.py  train.py  export_onnx.py  sample.py
/reference
  stil.png
```

---

## 5. Die 3D-Welt (PHASE 1 – hier anfangen)

### 5.1 Der Look – das Wichtigste

Orientier dich am Referenzbild: **weicher Anime-/Ghibli-artiger Zeichenstil**, wie eine handgezeichnete Illustration mit flachen, ruhigen Pastellfarben. Es soll in 3D genau so wirken wie das 2D-Bild.

- **Toon-Shading:** 2–3 harte Helligkeitsstufen, kein glänzendes Specular, kein Realismus. Eigenes Shader-Material (oder `MeshToonMaterial` + `onBeforeCompile`).
- **Schatten werden eingefärbt, nicht dunkel:** Schattenseiten gehen ins Lavendel/Blaugrau, nie ins Schwarze. Kontrast ist niedrig.
- **Outlines:** dünne, **dunkelgraue (nicht schwarze)** Konturen wie Tusche-Linien, ca. `#3a3a46`. Inverted-Hull für Objekte/Charakter, optional ein Kanten-Postprocess-Pass (Tiefe + Normalen) für Silhouetten.
- **Leichte Papier-/Grain-Textur** als Overlay, minimales Color-Grading, kein starkes Bloom. Gutes Anti-Aliasing (SMAA/FXAA).
- **Farbpalette** (aus dem Bild geschätzt – bitte mit dem Bild abgleichen und in `palette.ts` zentral halten):
  - Himmel: blasses Blau-Lavendel `#dde3ee` → zum Horizont heller
  - Wolken: Creme `#f7f3ea`, Schatten `#e4dfe0`
  - Gras: `#c8d29a`, dunklere Flecken `#b4c184`
  - Baumkrone: dunkel `#7f9a7c`, hell `#c3d39a`
  - Stamm: `#7b6a60`, Licht `#a88a6a`
  - Steine: `#d2cbcc`, Schatten `#a9a4b6`
  - Ferne Hügel: `#a7b4a8`
  - Blume: Blütenblätter `#fbfaf5`, Mitte `#f2d36b`

### 5.2 Die Welt: klein, rund, mit einer komischen Mauer

- **Klein:** eine runde Insel, ca. **50 m Durchmesser**. Man soll alles auf einen Blick erfassen können.
- **Schwebende Insel:** die Welt ist eine Scheibe, die im Himmel schwebt. Die Unterseite ist eine felsige Erdunterseite mit ein paar hängenden Wurzeln, unten drunter ein Wolkenmeer.
- **Sanftes Gelände:** leicht hügelig, weich, nichts Steiles.
- **Die komische Mauer:** ein Ring aus alten, blass-lavendelgrauen Steinen ganz am Rand. Sie soll *seltsam* wirken:
  - verdächtig **perfekt kreisrund**, aber die Steine selbst sind unregelmäßig,
  - unterschiedlich hoch (Knie- bis Schulterhöhe), leicht schief, manche Steine **schweben ein paar Zentimeter** über den anderen,
  - ein paar **Lücken** – durch einige davon fließt Wasser nach draußen.
  - Hinter der Mauer: nur Himmel. Man sieht, dass die Welt dort aufhört.
- **Wasser, das runterfließt:** ein kleiner Bach / Teich in der Welt, der durch Lücken in der Mauer **über den Inselrand fällt**:
  - Toon-Wasser: flache Farbe, scrollende Noise-Linien, weiße Schaumränder an Kanten.
  - Wasserfall: gebogenes Mesh mit scrollender Streifen-Textur, unten löst er sich in Nebel-Partikel auf, die im Wolkenmeer verschwinden.
  - Das soll richtig gut aussehen – es ist ein Highlight.

### 5.3 Himmel als eigene Skybox (kein fertiges Bild)

- **Sky-Dome mit eigenem Shader:** Farbverlauf (Zenit → Horizont), steuerbar durch den Tageszyklus.
- **Wolken:** flache, cremefarbene, „ausgeschnittene" Wolken mit dunkler Kontur wie im Bild. Prozedural erzeugt (z. B. Formen in ein Canvas zeichnen → Billboard-Texturen), in mehreren Ebenen, die langsam driften.
- **Ferne Silhouetten:** weiche Hügel / andere schwebende Inseln weit weg am Horizont, blass, nicht erreichbar.
- **Nachts:** Sterne, Mond, tiefes Blau-Violett.

### 5.4 Tag-Nacht-Zyklus

- Keyframes mit Farbpaletten, weich interpoliert: **Morgen** (Pfirsich/Rosa), **Tag** (blasses Blau wie im Bild), **Abend** (Lavendel/Orange), **Nacht** (tiefes Blau, Sterne, etwas kühles Mondlicht).
- Steuert: Himmel, Sonnen-/Mondrichtung, Licht-Farbe, Schattenfarbe, Nebel, Wolkenfarbe.
- Tageslänge konfigurierbar (Standard z. B. 24 Minuten = 1 Tag), Debug-Slider zum Durchspulen.
- Tageszeit wird an die Welt-Engine gemeldet (sie wird nachts müde → später wichtig für ihr Verhalten).

### 5.5 Objekte (alle prozedural im Code erstellt)

Jedes Objekt: low-poly, toon-shaded, mit Outline, leichte zufällige Variation (Seed).
- **Baum:** Stamm mit ein paar verzweigten Ästen (Tube-Geometrie, rekursiv), Krone aus **wolkigen Blatt-Klumpen** mit gewelltem Rand wie im Bild, zweifarbig (dunkle Unterseite, helle Oberseite). Wiegt sich im Wind.
- **Stein:** verformtes Icosahedron, abgeflacht, lavendelgrau.
- **Blume:** fünf weiße Blütenblätter, gelbe Mitte, dünner Stiel, zwei Blätter, wiegt sich.
- **Gras:** instanzierte Grasbüschel (nicht flächendeckend, eher vereinzelt wie im Bild), Wind im Vertex-Shader.
- Weitere später erweiterbar (Busch, Pilz, Kaktus, Feuer, …) über ein einfaches Objekt-Registry-System.

**Wichtig für das Konzept:** Die Welt startet **leer** – nur Gras, Gelände, Mauer, Wasser, Himmel.
Objekte erscheinen erst, wenn ich sie einführe (vorerst per Befehl im Eingabefeld, z. B. `/spawn flower`, oder kleiner Debug-Knopf). Ein **Debug-Modus** spawnt alles zum Testen.

### 5.6 Kamera & Steuerung

- Standardansicht: **schräg von oben** (ca. 50–60°), die ganze Insel im Blick.
- **Maus:** Ziehen = um die Insel drehen, Scrollen = zoomen (begrenzt), Rechtsklick/Shift = verschieben (auf die Insel begrenzt). Weiche Dämpfung.
- Ganz rein- und runterzoomen bis fast auf Seitenansicht soll möglich sein.
- Knopf/Taste „Fokus auf sie": Kamera fährt sanft zu ihr.
- Touch-Steuerung (Handy) mitdenken.

### 5.7 Der Charakter

Aussehen wie im Bild: langes, sehr helles (fast weißes/blondes) Haar, dunkle Schleife seitlich im Haar, große ruhige Augen, übergroßer cremefarbener schulterfreier Pullover, weite helle Hose, weiße Schuhe. Weich, ruhig, neugierig.

- **Phase 1:** ein schöner, einfacher **Platzhalter** (stilisierte Figur aus Primitiven, gleicher Toon-Look, mit Kopf, der sich drehen kann). Der Code soll so gebaut sein, dass ich später einfach ein echtes Modell reinwerfen kann.
- **Später:** ich erstelle sie in **VRoid Studio** (kostenlos) als `.vrm` → Laden mit `@pixiv/three-vrm`. Der MToon-Shader dort passt zum Stil. Animationen über VRMA oder umgezielte Mixamo-Animationen.
- **Animationen** (im Animations-State-Machine-System vorbereiten): Idle (Atmen, Blinzeln), Herumschauen, Hinsetzen/Sitzen (wie im Bild), Aufstehen, Gehen, zu Objekt gehen, Objekt berühren, „Autsch"-Reaktion, freudiges Hüpfen, Schlafen (nachts).
- **Kopf schaut** zu neuen Objekten / zur Kamera, wenn ich schreibe.
- Bewegt sich frei innerhalb der Mauer (einfache Kreis-Grenze, Hindernisse umgehen).

### 5.8 UI (minimal, wie im Bild)

- **Eingabefeld unten in der Mitte:** kein Kasten, nur handschriftlicher Text „Type something…" mit blinkendem Cursor, direkt über der Szene.
- **Sprechblase über ihrem Kopf:** Text in **Handschrift-Schrift** (z. B. Google Font „Patrick Hand" oder „Gaegu"), kleiner geschwungener Strich als „Zeiger" zu ihrem Kopf (wie im Bild), ohne Blasen-Rahmen. Folgt ihrem Kopf in 3D (CSS2DRenderer / Projektion), Schreibmaschinen-Effekt, blendet nach einiger Zeit sanft aus.
- Sonst keine UI. Debug-Panel (lil-gui) nur mit Taste.

### 5.9 Lebendige Details

Wind in Gras/Bäumen/Blumen, driftende Wolken, fließendes Wasser, Wasserfall-Nebel, nachts ein paar Glühwürmchen, gelegentlich ein vorbeiwehendes Blütenblatt. Sound später.

### 5.10 Performance

Ziel: 60 fps auf einem normalen Laptop (integrierte Grafik), auch auf dem Handy brauchbar. Instancing, low-poly, eine Schatten-Kaskade oder weiche Blob-Schatten, Pixel-Ratio begrenzen. Das Modell braucht später auch noch GPU-Zeit.

### Phase 1 ist fertig, wenn …

- die Insel mit Gras, Gelände, komischer Mauer, Bach und Wasserfall über den Rand steht,
- Himmel/Wolken/Tageszyklus laufen,
- Baum, Stein, Blume prozedural erzeugt und per `/spawn` platzierbar sind,
- Kamera mit Maus steuerbar ist,
- der Platzhalter-Charakter herumläuft/sitzt/schaut,
- Eingabefeld und Sprechblase funktionieren (vorerst gibt sie einfach `...` oder den Debug-Text aus),
- und das Ganze **wie das Referenzbild aussieht**.

---

## 6. Welt-Engine, Körper & Schmerz (Phase 2)

- **Objekte haben Eigenschaften:** z. B. `{ name: "cactus", sharp: true }`, `{ name: "fire", hot: true }`, `soft`, `wet`, `cold`, `smells`, `edible` …
- **Events:** `seen`, `touched`, `hurt`, `told`, `ate`, `night_came`, …
- **Schmerz kommt aus der Simulation:** Berührt sie etwas `sharp`/`hot` → `hurt`-Event, `pain` steigt. Das ist Welt-Physik, keine geskriptete Antwort.
- **Körperzustand:** `pain`, `fear`, `happy`, `curious`, `tired` (0–1), klingen über Zeit ab. Nachts steigt `tired`.
- **Zwei Wege, zu lernen, dass etwas wehtut:**
  - *Erfahrung:* „I touched the cactus. It hurt me." → starke Erinnerung.
  - *Erzählt bekommen:* „fire is hot, it hurts" → schwächerer Glaube, bis sie es selbst erlebt.
- **Verallgemeinerung macht die Engine, nicht das Modell:** nach 2+ schmerzhaften Erfahrungen mit `sharp` speichert die Engine die Regel „sharp things hurt" als gelernte Überzeugung.
- Sie meidet Dinge, die ihr wehgetan haben (Bewegungs-Logik liest das Gedächtnis).

## 7. Gedächtnis (Phase 3)

IndexedDB, strukturiert – **kein Embedding-Modell** (das wäre vortrainiert), sondern symbolische Suche.

Stores:
- `objects` – Name, Eigenschaften, Fakten, Quelle (`told`/`experienced`), Stärke, zuerst/zuletzt gesehen
- `episodes` – Zeitstempel, Event-Typ, beteiligte Objekte, kurzer Satz („I touched the cactus. It hurt.")
- `beliefs` – gelernte Regeln („sharp things hurt")
- `places` – Orte in ihrer Welt (später)
- `conversation` – Chat-Verlauf

**Fakten aus meinen Sätzen extrahieren:** einfacher Parser für Muster wie „X is Y", „X hurts", „this is a X", „X can Y". (Das ist Speicher-Logik, keine Antwort-Logik – erlaubt.)

**Retrieval:** Für jede Antwort die relevantesten Erinnerungen holen – nach Namens-Treffer in meiner Nachricht, Objekten in ihrer Nähe, Aktualität und Stärke. Top-k, bis ein Token-Budget (~150 Tokens) voll ist.

Export/Import des Gedächtnisses als JSON (Backup), Reset-Knopf.

## 8. Das Sprachmodell

### 8.1 Architektur (~5,9M Parameter)

GPT-Decoder, bewusst simpel, damit der Export in den Browser einfach bleibt:
- `vocab = 4096`, `d_model = 256`, `n_layer = 6`, `n_head = 4` (Head-Dim 64), `context = 512`
- Pre-LayerNorm, GELU-MLP (4×), gelernte Positions-Embeddings, Weight-Tying (Embedding = Output)
- Rechnung: Embeddings ~1,05M + Positionen ~0,13M + 6 × ~0,79M ≈ **5,9M**
- Größe: ~12 MB (fp16) bzw. ~6 MB (int8)
- Später testbar: 10–30M Parameter (z. B. `d_model 384`, 8 Layer) – läuft auch noch im Browser.

### 8.2 Tokenizer

- Eigener **BPE-Tokenizer, ~4096 Tokens**, mit Byte-Fallback, trainiert auf meinem Datensatz (Hugging Face `tokenizers`).
- **Keinen** GPT-Tokenizer verwenden: zu großes Vokabular → Embedding-Tabelle größer als das ganze Modell.
- Unbekannte Wörter (z. B. „glimmerberry") werden in Teile zerlegt → sie kann neue Namen trotzdem lernen und wiederholen.
- Spezial-Tokens: `[state]` `[memory]` `[event]` `[you]` `[her]` `<end>`.
- Export als `tokenizer.json`. Der JS-Tokenizer muss **exakt** gleich tokenisieren wie der Python-Tokenizer → Paritäts-Test mit Beispielsätzen schreiben.

### 8.3 Prompt-Format (Training und Inferenz identisch!)

```
[state] pain: high, fear: medium, time: evening
[memory] cactus: sharp. cactus hurt me. flower: white, smells nice.
[event] you show: cactus
[you] do you want to touch it?
[her] no! the cactus hurts. i do not touch it.<end>
```

### 8.4 Datensatz (Phase 4) – das Herzstück

Mischung aus:
1. **Einfache Sprache:** z. B. TinyStories (Hugging Face) als Basis für Grammatik/Satzbau. Filtern: Eigennamen von echten Orten/Personen, Länder, Marken raus.
2. **Synthetische Gedächtnis-Dialoge** (eigener Generator `datagen.py`, sehr viel Variation), die genau das Format oben nutzen und folgendes beibringen:
   - **Fakten aus `[memory]` in die Antwort kopieren** – das ist der wichtigste Trick, damit „sie sich erinnert".
   - Viele **erfundene Fantasie-Wörter** als Objektnamen (glimmerberry, plonk, vessa …), damit das Modell lernt, Namen aus dem Gedächtnis zu übernehmen statt sich auf eigenes Wissen zu verlassen.
   - **Nachfragen bei Unbekanntem:** steht ein Objekt nicht im Gedächtnis → „what is that? does it hurt?"
   - **Schmerz & Gefühle:** „ouch! it hurts!", Meiden von Dingen, die wehgetan haben, Angst, Freude.
   - **Körperzustand** beeinflusst den Ton (müde, glücklich, ängstlich).
   - **Auf frühere Erlebnisse verweisen:** „i remember the flower. it was white."
   - Zugeben, etwas nicht zu wissen: „i do not know. can you tell me?"
3. Kein unnötiges Weltwissen: keine Geschichte, Länder, berühmten Personen, echten Ereignisse.

Ziel: einige zehn bis hundert Millionen Tokens. Generator deterministisch über Seed, damit reproduzierbar.

### 8.5 Training (Phase 5)

- PyTorch, AdamW, LR ~1e-3 mit Warmup + Cosine-Decay, Mixed Precision, Gradient-Clipping.
- **Checkpoints speichern und fortsetzen können** (Modell, Optimizer, Schritt, Config).
- Regelmäßig Beispiel-Antworten zu festen Test-Prompts ausgeben (Gedächtnis-Kopie, Schmerz, unbekanntes Objekt).
- Läuft lokal auf meinem PC oder auf Colab/Kaggle. Ein 5M-Modell braucht ein paar Stunden.
- `export_onnx.py`: Export nach ONNX (fp16, optional int8), plus `config.json`.

### 8.6 Inferenz im Browser (Phase 6)

- `onnxruntime-web` mit WebGPU, WASM-Fallback. Modell beim ersten Laden im Cache (Cache API) speichern.
- Sampling: Temperatur ~0,8, Top-k 40, leichte Repetition-Penalty, max. ~60 Tokens, Stopp bei `<end>`.
- Generierung in einem Web Worker, damit die 3D-Szene flüssig bleibt.
- Tokens nacheinander in die Sprechblase streamen.
- KV-Cache als spätere Optimierung.

## 9. Hosting auf Vercel

- Vite-Build ist rein statisch → einfach das Repo mit Vercel verbinden, fertig.
- Modell + Tokenizer liegen in `/public/models` (nur ein paar MB).
- Kostenloser Hobby-Plan reicht (ist für private, nicht-kommerzielle Projekte gedacht).
- Alles läuft beim Nutzer im Browser → keine Serverkosten.

## 10. Realistische Grenzen (bewusst akzeptiert)

- Sie redet einfach, wie ein kleines Kind. Kein Denken, keine langen Erklärungen. **Das ist okay und passt zu ihr.**
- Kleiner Kontext (512 Tokens) → nur eine Handvoll Erinnerungen pro Antwort.
- Manchmal Unsinn oder Wiederholungen → Sampling-Tuning und besserer Datensatz helfen.
- Schlussfolgerungen („Messer ist spitz → tut bestimmt weh") macht die Welt-Engine, nicht das Modell.
- Ohne WebGPU (alte Browser) ist es langsamer.

## 11. Roadmap

1. **3D-Welt & Look** ← *hier starten* (Abschnitt 5)
2. **Welt-Engine:** Objekte, Eigenschaften, Events, Körperzustand, Schmerz, Charakter-Bewegung & Animationen
3. **Gedächtnis:** IndexedDB, Fakten-Parser, Retrieval, Debug-Ansicht „was sie weiß"
4. **Datensatz + Tokenizer** (Python)
5. **Training** des 5M-Modells, Checkpoints, Test-Prompts
6. **Browser-Inferenz** + alles verbinden (Prompt-Builder → Modell → Sprechblase → neue Erinnerungen)
7. **Feinschliff:** echtes VRM-Modell, mehr Animationen, Sound, Deploy auf Vercel

Arbeitsweise: modular, TypeScript strict, kleine saubere Dateien, Kommentare auf Englisch. Bei größeren Design-Entscheidungen kurz fragen. Gib mir bei Code-Änderungen immer die **vollständigen Dateien**, keine Teil-Diffs.

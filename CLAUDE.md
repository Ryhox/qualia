# Projekt: Ein kleiner KI-Charakter in einer leeren Welt

> **An Claude:** Das ist das komplette Projekt-Briefing. Lies es ganz, bevor du anfängst.
> Arbeite **Phase für Phase** (Reihenfolge und aktueller Stand: Roadmap ganz unten).
> Das Stil-Referenzbild liegt unter `reference/stil.webp` – schau es dir genau an, es ist der Maßstab für den Look.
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
- Sie redet **natürlich, frech und poetisch** – keine Kindersprache, nicht tsundere (Details: 8.5). Wenig Wissen heißt nicht Kindersprache.
- **Nichts an ihrem Innenleben ist hardcodiert:** Was sie tut, erwartet, mag und fühlt, wird gelernt. Fest sind nur Physik, Körper, Reflexe und wie ein Gefühl *aussieht*.
- **Keine Meinung ohne AI:** Bevor das Sprachmodell da ist, hat sie keine Vorlieben. Und nie eine Meinung über etwas, das sie nicht kennt – dann ist es „something", und sie fragt.

Die Gesprächssprache mit ihr ist **Englisch** (das Modell wird auf Englisch trainiert).

## 2. Harte Regeln (nicht verhandelbar)

- **Kein vortrainiertes LLM in ihr** (kein GPT, Llama, Qwen, …) und **keine externen KI-APIs** zur Laufzeit.
- Ausnahme nur für **Trainingsdaten, offline:** Claude schreibt einen Kern an Dialogen, ein offenes LLM (Apache 2.0 o. ä.) vervielfacht sie. In ihr selbst steckt davon nichts.
- Ein **eigenes, kleines GPT-artiges Transformer-Modell**, von Grund auf trainiert (zufällig initialisierte Gewichte).
- Ihre Antworten werden **vom Modell generiert** – keine Antwort-Templates, keine Regel-Antworten, keine Auswahl aus vorgefertigten Sätzen.
- Ihr **Wissen über die Welt kommt aus ihrem Gedächtnis** (IndexedDB), nicht aus dem Modell. Das Modell kann nur Sprache.
- Alles läuft **lokal im Browser** (WebGPU, WASM als Fallback). Kein GPU-Server.
- Hosting: **Vercel, kostenlos** – also ein rein statischer Build.
- Für die *Welt* (Physik, Objekte, Schmerz als Körperreaktion, Animationen) sind normale Regeln/Code okay. „Kein Scripting" gilt für alles, was sie **sagt, will, glaubt, mag und fühlt**.

## 3. Gesamtarchitektur

```
Ich tippe ──► Prompt-Builder ◄── Gedächtnis (IndexedDB)
                  ▲    ▲
                  │    └── Körperzustand (pain, fear, happy, tired, curious, hungry)
                  └─────── Welt-Engine (Objekte, Eigenschaften, Events, Tageszeit)
                  │
                  ▼
          Tokenizer (BPE, ~8192) ──► Transformer ~60M (WebGPU) ──► Emotion + Text
                                                                    │
                                     Sprechblase über ihrem Kopf ◄──┘
                                     + neue Erinnerungen speichern
```

Saubere Trennung:
- **Welt-Engine** (`/engine`) = was passiert: Physik, Dinge, Körper.
- **Geist** (`/mind`) = kleine Netze ab Zufallsgewichten, die live im Browser lernen: Vorhersage und Wille.
- **Gedächtnis** = was sie weiß und erlebt hat.
- **Modell** = wie sie es in Worte fasst.

## 4. Tech-Stack & Ordnerstruktur

- **Web:** Vite + TypeScript (strict) + Three.js (vanilla, kein React nötig). Statischer Build → Vercel.
- **Gedächtnis:** IndexedDB (`engine/storage.ts`).
- **Inferenz:** eigener Code, **kein `onnxruntime-web`**: WebGPU (`ai/gptGpu.ts`) und Prozessor als Fallback (`ai/gptCpu.ts`), beide mit KV-Cache und ganzzahligen Gewichten (4/8 bit). Beide müssen dasselbe rechnen (`speedtest.ts` prüft das).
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
    /engine      worldState, things, body, storage
    /mind        mind, foresight, will, percept, kinds, episodes, report
    /memory      memory, parse, facts, conversation, happenings, retrieval, backup
    /ai          nn (eigene kleine Netze), promptBuilder, später: tokenizer, model, sampler
    /draw        Zeichenblatt, gezeichnete Dinge, Emotes
  /public/models   model-60m.bin, model-30m.bin, model-6m.bin, tokenizer.json
/training
  datagen.py  filter.py  tokenizer.py  model.py  train.py  export_weights.py  sample.py
  /dialogues   voice_01.jsonl, … (der geschriebene Kern)
/reference
  stil.webp
```

---

## 5. Die 3D-Welt (Phase 1, gebaut)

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

Wind in Gras/Bäumen/Blumen, driftende Wolken, fließendes Wasser, Wasserfall-Nebel, gelegentlich ein vorbeiwehendes Blütenblatt. Sound später.

### 5.10 Performance

Ziel: 60 fps auf einem normalen Laptop (integrierte Grafik), auch auf dem Handy brauchbar. Instancing, low-poly, eine Schatten-Kaskade oder weiche Blob-Schatten, Pixel-Ratio begrenzen. Das Modell braucht später auch noch GPU-Zeit (während sie antwortet: 30 fps und weniger Auflösung auf dem Handy).

### Phase 1 ist fertig, wenn …

- die Insel mit Gras, Gelände, komischer Mauer, Bach und Wasserfall über den Rand steht,
- Himmel/Wolken/Tageszyklus laufen,
- Baum, Stein, Blume prozedural erzeugt und per `/spawn` platzierbar sind,
- Kamera mit Maus steuerbar ist,
- der Platzhalter-Charakter herumläuft/sitzt/schaut,
- Eingabefeld und Sprechblase funktionieren (vorerst gibt sie einfach `...` oder den Debug-Text aus),
- und das Ganze **wie das Referenzbild aussieht**.

---

## 6. Welt-Engine, Körper & Geist (Phase 2)

**Fest (Physik und Körper):**
- **Dinge haben Eigenschaften:** `soft, sharp, hot, cold, wet, sticky, smells nice, sweet, sour, bitter, salty, edible`. Auch Bäume, Steine, Blumen und der Teich sind Dinge, die ihr anfangs fremd sind.
- **Sinne:** Augen (`sharp`, `wet`), Nähe (+ `hot`, Geruch), Berührung (+ `soft`, `cold`, `sticky`), Mund (+ Geschmack). Was ein Sinn nicht hergibt, weiß sie nicht. Was sie nie gesehen hat, existiert für sie nicht.
- **Körper (0–1):** `pain, fear, happy, curious, tired, hungry` plus Spuren `wet, cold, sticky`. Angeborene Bedürfnisse: Hunger, Müdigkeit, Neugier stillen, Schmerz vermeiden.
- **Events:** `seen, touched, ate, hurt, asks, named, dressed, emotion, opinion, …`, später `told`.

**Gelernt (Netze ab Zufallsgewichten, live im Browser):**
- **Vorhersage** (`foresight`): 5 Netze sagen voraus, was beim Anfassen/Essen passiert. Uneinigkeit = Unwissen = Neugier.
- **Wille** (`will`): Q-Learning über alles, was sie gerade tun könnte (stehen, gehen, sitzen, schlafen, hüpfen, anfassen, essen, fragen, zurückweichen). Im Schlaf übt sie Erlebtes.
- **Verallgemeinerung** („sharp things hurt") wird aus den Netzen *ausgelesen*, nicht gezählt.
- **Angst** nur vor dem, was sie sicher als schmerzhaft erwartet.

**Erfahren vs. erzählt:** Erlebtes zählt voll, Erzähltes (`Mind.hear`) deutlich schwächer.

**Meinungen und Emotionen** kommen ausschließlich vom Sprachmodell:
- Meinung nur über `Mind.formOpinion`, nur bei Dingen, deren Namen sie kennt und die sie erlebt hat.
- Emotion als eigenes, unsichtbares Token pro Antwort (`character/emotions.ts`). Kein Wort darf eine Emotion auslösen. Fest ist nur das Bild dazu.
- Körpereffekte (Aua-Sterne, Schweiß, Schnee, Tropfen, Zzz, ?, !) zeigen nur den Körper.

## 7. Gedächtnis (Phase 3)

IndexedDB, strukturiert – **kein Embedding-Modell**, sondern symbolische Suche.

- **Erlebtes** (`/mind`): `kinds` (was sie von jeder Art Ding weiß, samt ihrem Wort dafür), `episodes` (was passiert ist). Regeln werden aus den Netzen ausgelesen (`mind/report.ts`).
- **Gesagtes** (`/memory`): `facts` (Behauptungen über Dinge, über mich, über sie, über „sharp things"), `conversation` (Chat-Verlauf), `happenings` (was gerade eben passiert ist). Später: `places`.
- **Parser** (`memory/parse.ts`): „this is a X", „it is called X", bloßes „X" als Antwort auf ihre Frage, „X is/can/hurts …", „sharp things hurt", „my name is …". Nur Speicher-Logik, nie Antwort-Logik. Was er nicht versteht, bleibt als Gespräch erhalten.
- **Was „this/it" meint:** wonach sie gefragt hat, worüber wir gerade reden, was ich gerade gezeigt habe, womit sie sich beschäftigt.
- **Erzählt vs. erlebt:** Ein Fakt ist `told`, bis sie es selbst herausfindet; dann `confirmed` oder `wrong`. Physisches geht schwach gewichtet an die Vorhersage (`Mind.hear`).
- **Ohne Wort** heißt ein Ding so, wie es aussieht: „something small and red".
- **Retrieval** (`memory/retrieval.ts`): Namens-Treffer, Thema, Sichtweite, Aktualität, Stärke; beste zuerst, ~150 Tokens.
- **Prompt** (`ai/promptBuilder.ts`): das exakte Format aus 8.3.
- Backup als JSON, Laden, Reset (zwei Klicks): F2 → memory.

## 8. Das Sprachmodell

### 8.1 Architektur (~60M Parameter)

GPT-Decoder, bewusst simpel:
- `vocab = 8192`, `d_model = 768`, `n_layer = 8`, `n_head = 12` (Head-Dim 64), `context = 512`
- Pre-LayerNorm, GELU-MLP (4×), gelernte Positions-Embeddings, Weight-Tying
- Rechnung: Embeddings ~6,3M + Positionen ~0,4M + 8 × ~7,1M ≈ **63M**
- Breit statt tief: weniger GPU-Aufrufe, das hilft auf dem Handy.
- Größe: ~63 MB (int8), **~35 MB (4 bit, Ziel)**; mit Quantisierung im Blick trainieren.
- **Kleinere Varianten** mit gleichem Tokenizer und Prompt-Format: 6M (256 × 5, auch Testlauf der ganzen Kette) und 30M (512 × 8) für schwächere Geräte. Größen in `ai/gpt.ts`.
- **Speed-Test** (`/speedtest.html`, Zufallsgewichte, 4 bit): RTX 3050 Ti 60M 110 Tokens/s, 256 Tokens Prompt in 0,22 s; 6M auf dem Prozessor (Ryzen 6800H) 66 Tokens/s, Prompt 2,4 s. Handys sind noch nicht gemessen.

### 8.2 Tokenizer

- Eigener **BPE-Tokenizer, ~8192 Tokens**, mit Byte-Fallback, trainiert auf unserem Datensatz (Hugging Face `tokenizers`). Kein GPT-Tokenizer.
- Unbekannte Wörter (z. B. „glimmerberry") werden zerlegt → sie kann neue Namen lernen und wiederholen.
- Spezial-Tokens: `[memory]` `[event]` `[state]` `[you]` `[her]` `<end>` und je eins pro Emotion (`<none>`, `<love>`, `<pout>`, …, Liste in `character/emotions.ts`), dazu Tokens für Meinungen.
- Der JS-Tokenizer muss **exakt** wie der Python-Tokenizer arbeiten → Paritäts-Test.

### 8.3 Prompt-Format (Training und Inferenz identisch!)

Stabiles zuerst, Wechselndes zuletzt, damit der KV-Cache gültig bleibt. Das Gedächtnis kann gelesen werden, während ich noch tippe.

```
[memory] cactus: sharp. it hurt me. you said it is green. your name is emanuel.
[you] … 
[her]<grin> …<end>
[event] you show: cactus
[state] pain: medium, fear: high, time: day, sees: cactus, something small and red
[you] do you want to touch it again?
[her]<grin> No, once was plenty. But I'd love to watch you try.<end>
```

Den Prompt erzeugt `ai/promptBuilder.ts`; die Trainingsdaten nutzen exakt dieses Format. `[event]` ist aus ihrer Sicht: „you" bin ich, „i/me" ist sie. Dinge ohne bekannten Namen heißen nach ihrem Aussehen.

### 8.4 Daten (Phase 4) – das Herzstück

Kein TinyStories (Kindersprache).
1. **Alltagsdialoge** (z. B. SODA), für die allgemeine Sprache – Lizenz und Bedingungen vorher prüfen.
2. **Gefilterte Erzähltexte** (z. B. gemeinfreie Romane), für die allgemeine Sprache.
3. **Dialoge in ihrer Stimme** (~5–6 Mio. Tokens, eigener Trainingsschritt danach):
   - Claude schreibt den Kern (`training/dialogues/*.jsonl`), als Vorbild, Test und letzter Trainingsschritt.
   - Ein offenes 8B-LLM (Kaggle) vervielfacht auf ~100.000 Dialoge; `datagen.py` setzt Zustände, Erinnerungen und Fantasie-Namen ein (Seed, reproduzierbar).
   - `filter.py` wirft raus: Widerspruch zum Gedächtnis, Weltwissen, Romantisches, Sternchen-Aktionen, Wiederholungen. Claude prüft Stichproben.

Was sie daraus lernt: Fakten aus `[memory]` nutzen statt raten; Unbekanntes erfragen; „I don't know"; Körperzustand färbt den Ton; Meinung aus Erlebtem bilden; Emotion passend zur Lage wählen. **Derselbe Satz kommt mit verschiedenen Zuständen und Emotionen vor**, damit kein Wort an ein Gefühl gekoppelt wird. Echte Namen, Orte und Marken filtern; ganz verhindern lässt sich durchsickerndes Weltwissen nicht.

### 8.5 Ihre Stimme (von mir bestätigt)

- Natürliches, flüssiges Englisch, ein bis drei kurze Sätze. **Frech und poetisch**, offen und warm.
- Frech = verspielt. **Nicht tsundere:** kein Leugnen, kein „hmph", sie sagt, was sie fühlt.
- Poesie kommt aus ihrer kleinen Welt (Gras, Licht, Wolken, Wasser).
- **Keine \*Aktionen\* im Text.** Gefühl zeigt sie über Emotion-Tokens.
- Zuneigung ist warm und unschuldig, nie romantisch.
- Beispiel: *„Do you feel lonely?" – „Mh, sometimes, when you're not around. The island gets so quiet I can hear the grass think."*

### 8.6 Training (Phase 5)

- PyTorch, AdamW, Warmup + Cosine-Decay, Mixed Precision, Gradient-Clipping, **Checkpoints fortsetzbar**. Kaggle (2× T4) oder lokal (RTX 3050 Ti, 4 GB).
- Reihenfolge: (1) allgemeine Sprache, (2) ihre ~100.000 Dialoge, (3) nur der geschriebene Kern. Ab (2) zählt der Loss nur auf ihren Antworten.
- Erst 6M komplett durch die Kette, dann 60M mit demselben Code.
- Feste Testgespräche mit Fantasiewörtern, die nie im Training vorkamen (Gedächtnis, Unbekanntes, Schmerz, Emotion).
- `export_weights.py`: 4/8 bit im Format von `ai/gpt.ts` (eine Skala und ein Bias je Zeile), plus Config. Das PyTorch-Modell muss dieselbe Architektur haben (GELU in der tanh-Form, LayerNorm-eps 1e-5, Kopfbreite 64).

### 8.7 Inferenz im Browser (Phase 6)

- Eigene Engine (`ai/gptGpu.ts`, `ai/gptCpu.ts`), im Web Worker, **KV-Cache von Anfang an**. Modell über die Cache API speichern.
- Gedächtnis schon verarbeiten, während ich tippe. Beim Start kurz messen und 60M, 30M oder 6M wählen; ohne WebGPU 6M auf dem Prozessor. Sie soll auf so gut wie jedem Gerät laufen.
- Ziel: mindestens 8 Tokens/s (so schnell schreibt die Sprechblase).
- Sampling: Temperatur ~0,8, Top-k 40, leichte Repetition-Penalty, max. ~60 Tokens, Stopp bei `<end>`.
- Das erste Token ist die Emotion (→ Emote, nie als Text), danach streamt der Text in die Sprechblase.
- Optional später: 6M als Draft-Modell (spekulatives Decoding).

## 9. Hosting auf Vercel

- Vite-Build ist rein statisch → einfach das Repo mit Vercel verbinden, fertig.
- Modell + Tokenizer liegen in `/public/models` (~35 MB, nur beim ersten Besuch geladen).
- Kostenloser Hobby-Plan reicht (ist für private, nicht-kommerzielle Projekte gedacht).
- Alles läuft beim Nutzer im Browser → keine Serverkosten.

## 10. Realistische Grenzen (bewusst akzeptiert)

- Kurze, natürliche Gespräche über ihre Welt – kein ChatGPT-Niveau, keine langen Gedankengänge.
- Kleiner Kontext (512 Tokens) → nur eine Handvoll Erinnerungen pro Antwort.
- Manchmal Unsinn oder Wiederholungen → Sampling-Tuning und besserer Datensatz helfen.
- Schlussfolgerungen („Messer ist spitz → tut bestimmt weh") macht ihr Geist (Vorhersage-Netze), nicht das Sprachmodell.
- Das Sprachmodell lernt im Browser nicht weiter; neues Wissen steckt im Gedächtnis und in den kleinen Netzen.
- Gibt es nur wenig Essen in der Nähe, bleibt sie oft länger hungrig, bis sie es gelernt hat.
- Ohne WebGPU (alte Browser) ist es langsamer.

## 11. Roadmap

1. **3D-Welt & Look** (Abschnitt 5) – gebaut; Dinge werden gezeichnet (`/spawn` öffnet das Zeichenblatt), die Figur ist ein animiertes GLB
2. **Welt-Engine, Körper & Geist** (Abschnitt 6) – gebaut, wartet auf mein OK
3. **Gedächtnis** (Abschnitt 7) – gebaut, wartet auf mein OK
4. **Speed-Test** – gebaut, am PC gemessen, Handy fehlt noch. Dann **Daten + Tokenizer** ← *hier sind wir, siehe 12*
5. **Training:** erst 6M, dann 60M
6. **Browser-Inferenz** + alles verbinden (Prompt-Builder → Modell → Emotion + Sprechblase → neue Erinnerungen)
7. **Feinschliff:** VRM-Modell, mehr Animationen, Sound, Deploy auf Vercel

Arbeitsweise: modular, TypeScript strict, kleine saubere Dateien, Kommentare auf Englisch. Bei größeren Design-Entscheidungen kurz fragen. Gib mir bei Code-Änderungen immer die **vollständigen Dateien**, keine Teil-Diffs.

---

## 12. Handover: continue here (as of Dec 1, 2026)

> **To Claude:** When I say "continue" or "mach weiter", read this section, check the state, and go on with the first open point. Keep it up to date. **Answer in English; everything you write is English.** This section overrides older statements above (context 512, SODA, 100,000 dialogues on Kaggle, TinyStories and so on).

### Now (Dec 9, 2026): a ready-made model is in the app
Decided by me on Dec 8: **for now** she speaks with **SmolLM2-135M-Instruct** (Apache 2.0), fine-tuned on all our chats; our own model from scratch stays the long-term plan (section 2 is paused for this, not dropped). Her name is **Qualia**; asked who made her or what model she is, she does not know.
- **Training:** `training/finetune.py` (full fine-tune, bf16, loss only on her line, output layer only where it counts so it fits in 4 GB; every chat alone, hand-written ones twice, and once more after 1 to 5 other chats as one long session; best held-out loss kept). One epoch is best (two overfit: 2.16 vs 2.34). About 10 min on the laptop. Output `data/pretrained/qualia-135M` (not in git). Also teaches: distractor lines in memory ("X: i only saw it."), chats where she is named otherwise are left out. `--size 360M --lora 64`: SmolLM2-360M with LoRA (rank 64, embeddings and norms trained too, merged at the end), about 50 min; held-out loss 1.99 vs 2.19 for 135M, clearly better answers.
- **Export:** `training/export_llama.py --check [--size 360M]`, keeps the other size in `models.json`: 8 bit per row (4 bit loses too much: loss 3.50 vs 2.15), parts of 40 MB `web/public/models/qualia-135m.bin.0..3` + `qualia-tokenizer.json`, context 4096. `web/public/models/tokenizer.json` is still the old 6M one.
- **Prompt (ChatML, same in training and `ai/promptBuilder.ts`):** system lines, then the whole conversation with `event` blocks in order (append-only, cut in halves when it outgrows the context), then `memory` (always begins with "i am qualia." — "my name is" got mixed up with "your name is"; old lines that fell out of the conversation come back here as "yesterday you said: …"), `state` (body, time, doing, sees with new/close/far), `user` (missing when she speaks by herself), then her `<emotion>text`.
- **Engine:** `ai/gptGpu.ts` and `ai/gptCpu.ts` also run llama (`arch: 'llama'`: RMSNorm, RoPE, grouped KV heads, SwiGLU). GPU = CPU = PyTorch (`web/tests/llama.ts`, speed test "Check the real model"). Processor path uses WebAssembly SIMD (`ai/matvec.wat`, built by `web/tools/wasm.mjs`): 28 tokens/s writing; GPU (integrated AMD) about 63–82 tokens/s. Prompt reading in groups (CPU: 4 tokens per pass over the weights, GPU: tiled matmul, 4 tokens per thread), in chunks of 48 that a newer prompt can interrupt. Context is sized by the measured reading speed: at least 1200 tokens, and so that re-reading after a cut (the newer half of the conversation plus memory and state) takes at most ~6 s; what falls out comes back through memory (lines of the last 15 minutes, and her own of the last hour, are not brought back: they only echoed).
- **Which voice:** `ai/voice.worker.ts` loads the 135M first (graphics if ≥ 8 tokens/s, else processor). On graphics ≥ 22 tokens/s, with ≥ 8 GB memory and no mobile/save-data connection, the 360M (365 MB) downloads in the background and takes over between two answers if it writes ≥ 9 tokens/s (the bubble writes 8); next visit it is taken from the cache first. Downloads wait until the island's own files are in (`holdDownloads`).
- **Weak computers:** `render/quality.ts`: when frames are slow, shadows every second frame, then a 2048 shadow map, then fewer pixels (a pixel step that does not help is undone). Measured with Chrome slowed 4×: ~33 fps, sharp. The island opens before the voice is ready (a small handwritten note shows its progress), up to 3 s grace if the voice is close.
- **Speaking by herself:** `ai/initiative.ts` decides only *when* (after she asked, got hurt, was shown something, you came back, …; rate-limited); the model writes the words or stays silent.
- **Loading screen:** in `index.html` + `src/loading.css` + `ui/loading.ts`; animations only on the compositor; every shader is compiled before the first frame (`render/warmUp.ts`, also shadow, water and post passes), measured: no frame gap over 50 ms during loading.
- **Likes:** when she talks about a thing she knows by name and has touched or tasted, the emotion the model chose for that line (`FEELING` in `character/emotions.ts`: love, yummy, happy … yuck, dislike, hurt) moves her opinion of it (`memory.feel` → `Mind.formOpinion`); her memory then says "glimmerberry: sweet. i can eat it. i love it." No word triggers it.
- **Sampling:** emotion only as the first token; no run of 4 tokens from her last 6 lines comes again (`speaker.ts`), so she does not copy herself; the ban only hits tokens that start a word and never the start of a name in her memory (it used to bend new names: "gloopnut" came out as "gloopamp").
- **Judging models:** `training/judge.py <model folders>`: 26 fixed cases (names, "are you chatgpt", which thing does what among several, likes, only seen/only told, old plans, no invented memories, no world knowledge, overeating, …), each a right and a wrong answer; a model passes a case if it finds the right one more likely. Held-out loss cannot compare runs on different chats (the held-out chats change), this can. Dec 9 (29 cases): 135M 27/29, 360M 29/29 (`chats_13.txt`: names asked again, the new thing rather than a flower); retraining moves a score by 1 to 3 cases either way, so keep the better run (backups next to `data/pretrained/qualia-<size>`). `JUDGE_CPU=1` while the card trains. `finetune.py --teacher <360M folder> --share 0.5` also learns from the 360M's whole judgement on her lines (distillation, fits in 4 GB); tried twice on the 135M (one epoch at 50 %, two at 70 %): margin 0.84 / 0.91 against 0.86, but 26 and 25 of 29, not kept. The judge also prints the margin (how much likelier the right answer is). Tried and undone: writing the look into memory lines ("florblewick (small and purple): ...") so "the purple one" finds its name: both sizes got worse (23 and 26) and still missed it.
- **The 7 checks in the app:** scratchpad `s_checks.mjs` (`VOICE=135M|360M`, address option `?voice=` pins a size). Runs vary: 135M 7/7, 6/7, 6/7; 360M (latest) 6/7, 7/7. What fails now and then: repeating a just-taught word when asked "what was it called again?", and talking about a flower instead of the new thing.
- **Chats:** `dialogues/chats_01..12.txt`; 10 to 12 (Dec 9) aim at the judge's weak spots: things kept apart, new things among known ones, identity, no invented memories, overeating, one thing after another in one chat, "what hurts / what can you eat". Distractors in training are now real memory lines from other chats, not only "X: i only saw it." Training data and the app write her name as "i am qualia." ("my name is" got mixed up with "your name is").
- **Memory:** conversation keeps 20,000 lines; `memory/retrieval.ts` brings back old lines that share rare words with what is said now.
- **Tests:** headless Chrome scripts were in the scratchpad (puppeteer-core with the installed Chrome, `--enable-unsafe-webgpu`), against a build on `127.0.0.1:4180`.

### Why a new plan
The first 6M model (context 512, SODA + 827 single replies) was **really bad** in my own tests. Cause: it was trained on single lines with random filler as earlier talk, so it learned to ignore the conversation; it never saw plain facts; it can only speak after I type. A model counts as finished only when it passes these **7 checks in real conversations in the app**:
1. [ ] follows the conversation (she asks about the green thing, I say "grass?", she takes it as the answer)
2. [ ] makes sense ("water is wet" got "Thank you. The whole island has put its shoulders down.")
3. [ ] answers what was just said, plainly and first
4. [ ] asks about things I spawn, on her own, without me typing
5. [ ] knows what is around her (near, new, what she is doing)
6. [ ] 2048 tokens of context, filled with the conversation and what happened in between, in order
7. [ ] repeats new words correctly

### Decided by me
- **No SODA, no replacing of words inside sentences, no hardcoded word lists** in the data preparation (that also goes for lists like HARMLESS). She must not pick up things like phones.
- **No Kaggle. Dialogues are made on the laptop**; it may take long. Written once, used for all three sizes.
- **6M trains on the laptop** (RTX 3050 Ti, 4 GB), **30M and 60M on my PC at home** (GTX 1070, 8 GB, no bf16: `train.py` must fall back to fp16 or fp32 there).
- **The chats have to be realistic:** I write short things and react to what she said ("lol what", "nah", "wait where?"), with typos and lower case. She answers in one short sentence, sometimes two, normal capitals, directly, cheeky and warm, only now and then something small and poetic. My side may mention work or phones; she then asks ("What's work?"). She never learns my typos: in the last stage the loss counts only on her lines.
- **Comparisons must be fair:** the same lines of the friend, word for word, for every model.
- Commits and pushes: **no co-author, no trace of AI** in the messages, my name only. CLAUDE.md may be in the repo. Ask before every push (the automatic one to the branch `progress` is approved).

### What the helper-model tests showed
Tested with `training/compare_writers.py` (chats with my wanted lines next to theirs):
- `gemma4:e4b` crashes in Ollama 0.32 (its draft part); as `gemma4-text` it runs, but is stiff, ignores "tired" and keeps asking about the wind. Out.
- `qwen3:4b-instruct`: too weak, stacks metaphors. Out.
- `qwen3-vl:8b-instruct` (Apache 2.0, already installed, at most 5 s per line): **best**, mostly answers and stays short, but guesses things she cannot know ("A berry? Or a crab's hat?") and repeats itself. Not good enough unfiltered.
- The lines Claude wrote by hand were better than all of them.

### The plan, in this order
1. [ ] **Written (finished on the progress page: `chatsFinished` in `training/plan.json`), waits for my OK: 325 chats**, read and checked by `training/chats.py` (format: its docstring; everything a prompt needs is there for each of her lines). The task was: **write about 300 full realistic chats by hand** (`training/dialogues/chats_*.txt`, format free to choose; hers with an emotion from `emotions.ts`). Cover the 7 checks: new things and their names, follow-ups and "it", short answers of mine ("yes", "no", "why", "grass?"), plain facts I teach, things she cannot know, what is around her, what she did, body states, memories from `[memory]`, her starting to talk by herself (event, no `[you]` line), being quiet when there is nothing to say. The `compare_writers.py` chats show the tone. Known gaps: only 8 quiet moments, few chats longer than 10 turns, few with several things in sight.
2. [ ] **Open decision, ask me first.** `training/generate.py` exists (keeps a chat up to one of her lines, writes only that line anew, four answers, filter, helper picks one). Tested on 12 places on Dec 1, not started for real: **35 s per line** (the 8b model sits 74 % on the processor), so 140,000 lines of hers would take about 57 days, not the 5 I had guessed; 4 to 5 of the 12 were bad even after the filter ("Big white thing? That's the sky."), emotion mostly `none`. Writing by hand made 325 chats in 8 min and is better. Without general language data, 5M tokens are the least a model from scratch needs; the hand-written chats alone are far from it. 
   **Decided by me instead (Dec 1):** Haiku writes the chats, no reviewing model (I chose it blind over Opus and Sonnet; trial in `data/trial`), I am OK with the terms, target 240,000 lines (`plan.json`). Round 1 is done: six Haiku agents, 900 chats, 5,856 lines in `data/written/haiku_*` (not in git), brief `training/brief.md`, checks `training/check_trial.py`, `training/overlap.py`. 25.4 M tokens (0.45 M output), about 8 min; 147 of 218 calls had over 100k context, which weighs more on the limit: give each agent about 60 chats next time. Weak: "then ..." opens 11.8 % of her lines (mine 7.2 %), 9.2 words per line (mine 6.0), `curious` 28 %, `none` 5 %, about 30 lines with words she cannot know. **I sort 30 of them on `localhost:5173/sort`** (`web/devSort.ts`, verdicts in `data/sorted.jsonl`); go on only when I like it, and put what I marked bad into the brief first. The plan before that:
   **Generator:** `qwen3-vl:8b-instruct` through Ollama writes only **her** lines, several answers per line; only the best stays (not words she cannot know, no repeating, answers my line). My side: hand-written chats, later real people's lines. **Stop after 500 and show me 20 random chats**; go on only with my OK. Output `training/data/generated.jsonl`, one conversation per line: `{"at": <unix time>, "turns": [...]}` (the progress page counts the turns). Target: `training/plan.json`; quality matters more than 280,000 lines.
   - Real people's lines: my own saved chats with her (**I said yes on Dec 1; keep them out of git**; not exported yet: no browser was connected. Either I save a backup with F2 > memory, or read IndexedDB `qualia`, store `mind`, key `memory` from `localhost:5173/progress`, which does not start the game) or open datasets written by people (check licenses first).
3. [ ] **New prompt format,** the same in `web/src/ai/promptBuilder.ts` and in the data: first the conversation with `[event]` lines in between, in order and append-only (so the cache stays valid), then `[memory]`, `[event]`, `[state]` (with what she is doing; `sees` with close/new/far, newest and nearest first), then `[you]` or, when she speaks by herself, nothing, then `[her]`. Cut the history in big blocks. Switch the app only together with a model of that format.
4. [ ] **App:** speak by herself when something new stands there, when she asks, gets hurt, I come back (rate-limited, words only from the model); `parse.ts` must take "grass?", "maybe a X", "you mean the X?" as answers when she has asked; remember what she asked in her own words; lower temperature (0.6).
5. [ ] **`tokenizer.py` and `train.py`** switched from SODA to the dialogues ("training": all dialogues, both sides; "her voice": only the hand-written ones, loss on her lines). Tokenizer writes `data/progress/tokenizer.json` as `{"vocab": 8192, "lines": n}`. `data/tokenizer.json` and `data/language.*` are leftovers of a cancelled run: do not use. About 5M tokens are little for 30M/60M: keep generating.
6. [ ] **Train 6M,** export, then **test script for the 7 checks**, which writes `data/progress/6M.test.json` as `{"at", "checked", "passed", "total": 7}`. Show me conversations, wait for my OK. Then 30M/60M at home.

### What exists
- `train.py` (continuable, logs to `data/progress/<size>.jsonl`, windows of 1024 and every eighth step 2048, memory limited to 85 % of the card), `model.py` (context 2048), `export_weights.py`, `sample.py`, `parity.py`, `run_chain.sh`, `datagen.py` and `dialogues/scenes_*.txt` (old single-line recipe).
- Browser: `ai/load.ts`, `sampler.ts`, `speaker.ts`, `voice.worker.ts`, `voice.ts`, `tokenizer.ts` work with the old 6M (tests `web/tests/gpt.ts`, `tokenizer.ts`: same as PyTorch). Old checkpoints: `training/checkpoints/old512`. `web/public/models/tokenizer.json` belongs to the old 6M; do not overwrite it before the new model is there.
- **Progress page:** `localhost:5173/progress` (live, running seconds) and `qualia.ryhox.dev/progress`. `web/devProgress.ts`, `web/devPublish.ts`, `web/progress.html`, `web/src/progress/`. Scribble style, no gradient, one bar per model with dots (training, her voice, testing, in the app), a shared bar (dialogues, tokenizer), each its own colour, only the fill boils. The dev server publishes to the branch `progress` (one commit, replaced, every 5 min, also without news) if `web/.env.local` has `PROGRESS_PUSH=1`; only on one computer at a time.
- **On the page:** `web/devTime.ts` counts active work only (marks in `data/progress/time.jsonl` as `{"at", "what"}`, silences over 5 min are breaks; training: its own log). Saving `chats_*.txt` marks itself; `tokenizer.py` (`what: tokenizer`) and the test script (`what: 6M testing`) have to add marks while they run. Widths on the bars follow the time: measured, or the guesses in `plan.json` (`minutes`), at least 12 % each. The dot of a running step shows a pencil that does not move. Online the page asks the GitHub API just after each update is due, the raw file (5 min cache) is the fallback.
- The dev server on 5173 was restarted on Dec 1 and publishes; it belongs to that chat and may end with it. Claude Code stops background jobs when memory runs low: do not restart them without my OK; for long runs close Brave and Discord.
- Older tests: `web/tests/parse.ts` (40 sentences), `life.ts`. Run: `cd web`, `npx rolldown tests/parse.ts --format esm --platform node -o <tmp>.mjs`, then `node <tmp>.mjs`.

### Format of the old scenes
Header `# a: sharp hurt | state: fear high | event: show a`, then `Y:` (me), `H <emotion>:` (her), several in a row are alternatives, `[x|y]` a choice inside a sentence, `> name a`: from here on she knows the word. All fields: docstring of `datagen.py`.

### Known weaknesses
- After a burn she is first afraid of harmless things too (her foresight generalises widely).
- With little food nearby she stays hungry for long.
- The parser only understands simple sentences.
- Section 5 describes the original plan (empty, procedural world); built are fixed trees, stones, flowers and loaded models.

### Practical
- Dev server: `npm --prefix web run dev -- --port 5173 --strictPort`. For testing use a build on `127.0.0.1:<other port>`, so my drawings and her memory on `localhost:5173` stay untouched (opening `localhost:5173/` in a browser tab counts as touching).
- Console: `window.qualia` (`mind`, `memory`, `prompt(text)`, `girl`, `drawn`, `voice`, …). F2 opens the debug panel.
- Bash heredocs here halve backslashes, and long ones break: write code with the Write tool.
- Emoji, long dashes and the like: set `PYTHONIOENCODING=utf8` when printing from Python.
- Disk: 39 GB free on Dec 1, after the losing Ollama models and `data/soda` were deleted. `prepare_soda.py` and `data/language.*` are leftovers of it (ask before deleting).

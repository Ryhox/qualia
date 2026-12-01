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

## 12. Übergabe: hier weitermachen (Stand 30.11.2026)

> **An Claude:** Sage ich „mach weiter", dann lies diesen Abschnitt, prüfe den Stand und mach beim ersten offenen Punkt weiter. Halte ihn aktuell und hake Erledigtes ab.

**Ziel gerade:** ein **6M-Modell komplett durch die Kette** (Daten → Tokenizer → Training → Export → Browser), lokal auf der RTX 3050 Ti, ohne Kaggle und ohne 8B. Danach 60M mit demselben Code (dann erst Kaggle und 8B-Dialoge).

**Freigegeben von mir:** PyTorch installieren, SODA laden, alles tun, was fürs 6M nötig ist. **Nicht freigegeben:** committen und pushen (mehrfach angeboten, noch nicht beantwortet; fast alles liegt nur lokal).

### Fertig
- [x] Phase 1–3, eigene GPT-Engine (`ai/gpt.ts`, `gptGpu.ts`, `gptCpu.ts`) und `/speedtest.html` (Handy noch nicht gemessen; WebGPU braucht HTTPS, z. B. über Vercel)
- [x] Slash-Autofill (`ui/commands.ts`), Emotionen (`character/emotions.ts`)
- [x] Tests: `web/tests/parse.ts` (40 Sätze) und `web/tests/life.ts` (Leben ohne 3D: `pain` oder `life <tage> <seed>`). Starten: `cd web`, `npx rolldown tests/parse.ts --format esm --platform node -o <tmp>.mjs`, dann `node <tmp>.mjs`
- [x] SODA liegt in `training/data/soda/train.parquet` (689 MB, CC BY 4.0, Nennung nötig; von InstructGPT geschrieben)
- [x] `training/dialogues/voice_01.jsonl`: 32 Dialoge, Stimme von mir bestätigt

### New plan (Dec 1, replaces the recipe below)
The first 6M model was bad. Before I see a model again it has to pass, in real conversations in the app:
1. [ ] follows the conversation (she asks about the green thing, I say "grass?", she takes it as the answer)
2. [ ] makes sense ("water is wet" gets an answer about water being wet)
3. [ ] answers what was just said, plainly and first
4. [ ] asks about things I spawn, on her own, without me typing
5. [ ] knows what is around her (near, new, what she is doing)
6. [ ] 2048 tokens of context, filled with the conversation and what happened in between, in order
7. [ ] repeats new words correctly

Decided: no SODA, no word replacement, no hardcoded word lists. Dialogues are written once for all sizes: by hand plus a local open model on the laptop (Ollama; testing `gemma4:e4b` and `qwen3:4b-instruct`). Target in `training/plan.json` (280,000 lines, about 5M tokens; too little for 30M/60M, keep generating). 6M trains on the laptop, 30M/60M on my PC (GTX 1070, 8 GB, no bf16). Live view: `localhost:5173/progress` (`web/devProgress.ts`, `web/src/progress/`). `train.py` and `tokenizer.py` still read SODA and have to be switched. Old checkpoints: `training/checkpoints/old512`.

### State of the chain (from here on in English, as I asked)
1. [x] **Environment:** `training/.venv`, PyTorch 2.14.1+cu126, CUDA works.
2. [x] **`prepare_soda.py`:** 545,352 conversations kept (46 %), 83M tokens with our tokenizer. English only.
3. [x] **Scenes:** `training/dialogues/scenes_01..04*.txt`, 278 scenes, 827 written replies.
4. [x] **`datagen.py`** (`python datagen.py 30000`): `data/voice_train.jsonl`, `data/voice_test.jsonl` (154 test prompts; their invented words never occur in training).
5. [x] **`tokenizer.py`** (+ `encode` -> `data/language.bin`), JS: `web/src/ai/tokenizer.ts`. Parity: `parity.py`, then `web/tests/tokenizer.ts` (4012/4012 the same). **A new tokenizer means training everything again.**
6. [x] **`model.py`, `train.py`:** 6M, stage 1 done (val loss 1.489), stage 2 done (4 epochs, held-back loss 0.218). Everything in one go, continuing where it stopped: `bash training/run_chain.sh 6M 260 4`.
7. [x] **Export:** `web/public/models/model-6m.bin` (6.7 MB, 8 bit); `web/tests/gpt.ts`: differs from PyTorch by 0.00003 %. On Nov 30 at about 21:55 Claude Code killed the chain's shell (and the dev server on 5173) because memory ran low; the script survived as an orphan and finished. `train.py voice` took 7.8 GB of memory; batches are padded to multiples of 32 since (effect not measured). **Do not restart either on your own, ask me first.**
   - Test answers: `training/data/sample.log`: right name 12/38, right sensation 32/44, same emotion as written 72/154 (others can fit too), ended properly 154/154. Weak: copying new names ("calrel" -> "olrel"), sometimes a wrong fact from memory or an answer that does not fit the question, replies are mostly the written ones (the held-back loss is optimistic: new words, same scenes). Ideas: more invented names in training, more scenes, a copying exercise, more epochs.
8. [ ] **Browser:** written and builds (`ai/load.ts`, `sampler.ts`, `speaker.ts`, `voice.worker.ts`, `voice.ts`, streaming in `speechBubble.ts`, `main.ts`); not yet tested with a model.
9. [ ] Evaluate the test conversations, show me, wait for my OK.

Meinungen (`Mind.formOpinion`) fürs 6M weglassen; erst Emotionen.

### Format der Szenen
```
# a: sharp hurt | state: fear high | event: show a
Y: Do you want to touch the {a} again?
Y: Will you touch the {a}?
H <scared>: No, once was plenty. My hand still tells the story.
H <grin>: I'd rather wave at it from here.
```
Several `Y` or `H` in a row are alternatives, `[x|y]` is a choice inside a sentence, `> name a`: from here on she knows the word. All header fields: docstring of `datagen.py`. Things without a name are called by their looks only.

### Bekannte Schwächen
- Nach einer Verbrennung fürchtet sie anfangs auch Harmloses (Vorhersage streut weit).
- Mit wenig Essen in der Nähe bleibt sie lange hungrig.
- Der Parser versteht nur einfache Sätze.
- Abschnitt 5 beschreibt noch die ursprüngliche Planung (leere, prozedurale Welt); gebaut sind feste Bäume, Steine, Blumen und geladene Modelle.

### Praktisch
- Dev-Server: `npm --prefix web run dev -- --port 5173 --strictPort`. Zum Testen einen Build auf `127.0.0.1:<anderer Port>` nehmen, damit meine Zeichnungen und ihr Gedächtnis auf `localhost:5173` unberührt bleiben.
- Konsole: `window.qualia` (`mind`, `memory`, `prompt(text)`, `girl`, `drawn`, …). F2 öffnet das Debug-Panel.
- Bash heredocs halve backslashes here: write code with regular expressions using Write/Edit.
- Große Dateien mit dem Write-Tool schreiben: sehr lange Bash-Heredocs brechen in dieser Umgebung ab.
- Die Platte ist knapp (~49 GB frei am Anfang).

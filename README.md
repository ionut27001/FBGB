# FBGB — AI Feed Guard pentru Helium / Chrome

Extensie Manifest V3 care filtrează în timp real postările de pe Facebook folosind un **model AI local** prin **Ollama** (sau orice server compatibil OpenAI precum LM Studio / `llama.cpp`). Pe această mașină rulează **100% pe GPU — NVIDIA RTX 3080 (10 GB VRAM)** cu `gemma3:4b` (Vision) și până la 4 postări analizate în paralel; merge și pe GPU-uri de 4 GB cu `OLLAMA_NUM_PARALLEL=1` și `qwen2.5:3b`.

## Ce filtrează

Implicit (profilul principal) sunt active aceste teme:
- **Politică & Propagandă** — propagandă politică, cult al personalității, politicieni și partide RO fără substanță/raționament real (păstrează analizele argumentate)
- **Sentimente negative** — rage-bait, panică/clickbait senzaționalist (ex. „VINE URGIA!”), scandal, spam emoțional
- **Instigare la ură** — rasism, xenofobie, hărțuire, insulte, incitare la violență
- **Conținut generat cu AI** — texte tipic AI/ChatGPT, povești inventate emotive, imagini AI slop (plus eticheta nativă „Conținut AI” a Facebook, instant)
- **Escrocherii & Leacuri false** — pharma fake news, „leacuri miraculoase”, suplimente/emulgel „minune”, scheme financiare, pseudo-știință. Reclamele de acest tip sunt prinse **instant** printr-un filtru rapid dedicat (produs-minune + preț/„Sponsorizat”), iar postările organice sunt evaluate de AI.

**Vânzările/reclamele obișnuite NU sunt blocate** (miere, mobilă, haine, decorațiuni, „Sponsorizat” normal) — categoria *Vânzări & Reclame* este oprită implicit. Rămân dezactivate implicit și **Pagini & Grupuri recomandate** și **Clickbait & Manipulare emoțională** (pot fi pornite din Setări).

## Funcționalități
- **Popup rapid** cu switch ON/OFF, toggles pe fiecare categorie, selector mod afișare (`Banner` / `Ascunde` / `Blur`), status live Ollama și contoare.
- **Pagină dedicată („Postări filtrate & Setări”)** cu:
  - Istoric complet al postărilor filtrate (căutare, filtrare pe categorie, sortare, link direct spre postare, buton „Permite autorul” / „Blochează pagina”, export JSON).
  - Configurare model AI, preseturi pentru 4 GB VRAM, toggle analiză imagini (Vision), slider sensibilitate, filtre rapide, cuvinte-cheie, pagini blocate și whitelist autori.
  - **Test Live AI (Playground)** pentru testarea clasificării pe orice text.
- **Analiză imagini (Vision)**: activă implicit — pentru modelele cu vedere (ex. `gemma3:4b`) se trimite prima imagine sau cadrul video (`poster`) al postării, redimensionat la 512px; se aplică doar dacă modelul suportă Vision (cu `qwen2.5:3b` se sare peste imagini). Host permission `*.fbcdn.net` este necesară pentru descărcarea imaginilor din service worker.
- **Feed stabil, fără reordonare**: postările nu sunt niciodată mutate/reordonate; cele care trebuie scoase sunt doar ascunse pe loc (`display:none`), iar restul rămân în ordinea lor. Când Facebook re-randează/inserează din nou o postare, verdictul se aplică instant din cache (fără flash și fără un nou apel AI).
- **Încărcare în loturi („load more before showing”)**: postările noi sunt acoperite cu un placeholder discret (fără etichete FBGB; pulse doar pe opacity, ieftin pentru GPU), analizate în loturi de **4** (o singură undă paralelă, ~2–3s) plus prefetch ~1 ecran în avans față de viewport; cele aprobate sunt afișate împreună abia după ce lotul e analizat, cele respinse rămân ascunse. Plasa de siguranță afișează lotul după max. 15s chiar dacă modelul e lent.
- **Fără etichete FBGB pe feed**: implicit nu se afișează nici „✓ FBGB · Curat”, nici „FBGB · analizează…”, nici bannerul — doar conținutul filtrat. (Se pot reactiva din Setări: „Indicator Analizează” / „Verdict badge”.)
- **Filtrare continuă la scroll**: feed-ul Facebook se derulează într-un container intern, deci extensia ascultă scroll-ul în faza de captură (pe orice container) + are o plasă de siguranță periodică — postările care apar la scroll sunt analizate și filtrate la fel ca prima pagină.
- **Ascundere automată pe Facebook (nativ)**: pentru fiecare postare filtrată, extensia apasă butonul nativ de ascundere al cardului (X-ul cu „Ascunde postarea de la …”) sau, dacă nu există, deschide meniul „···” și alege opțiunea nativă („Nu mă interesează” / „Ascunde postarea”). Dacă suprafața respectivă (ex. rezultatele căutării) nu oferă nicio opțiune de ascundere, postarea rămâne ascunsă local de extensie. Se poate opri din Setări.
- **CORS automat**: regula statică `declarativeNetRequest` elimină header-ul `Origin` pe cererile locale către `localhost` / `127.0.0.1`, evitând eroarea `403 Forbidden` din Ollama.

---

## 1. Setup Ollama & Modele pentru RTX 3050 Ti (4 GB VRAM)

Variabile de mediu setate de `scripts\ollama-launch.ps1` pentru fiecare profil:
- `OLLAMA_ORIGINS=*`
- `OLLAMA_FLASH_ATTENTION=1`
- `OLLAMA_KV_CACHE_TYPE=q8_0`
- `OLLAMA_KEEP_ALIVE=24h` — modelul rămâne încărcat (fără cold-start de ~7s)
- `OLLAMA_NUM_PARALLEL` — **dinamic**: 4 pe dock (RTX 3080), 1 pe laptop (RTX 3050 Ti) / CPU
- `OLLAMA_MAX_QUEUE=64`

### Profil hardware automat (dock RTX 3080 ↔ laptop RTX 3050 Ti)

Laptopul poate fi conectat la dock (RTX 3080, 10 GB) sau folosit singur (RTX 3050 Ti, 4 GB). Extensia se ajustează singură:

| | **Dock — RTX 3080 (10 GB)** | **Laptop — RTX 3050 Ti (4 GB)** | **Fără GPU (CPU)** |
|---|---|---|---|
| Model | `gemma3:4b` | `gemma3:4b` (text-only) | `qwen2.5:3b` |
| Vision (imagini / video) | ✅ 896px | ❌ (pe 4 GB e prea lent) | ❌ |
| Cereri paralele | 4 | 1 | 1 |
| Lot afișat | 4 | 2 | 1 |
| Context | 4096 | 2048 | 2048 |

Cum funcționează:
- `scripts\gpu-watch.ps1` (task `FBGB-GpuWatch`) citește GPU-urile cu `nvidia-smi` la fiecare 5s, expune profilul pe **`http://127.0.0.1:17422/gpu`** și, când dock-ul e conectat/deconectat, repornește Ollama ca să preia noul `OLLAMA_NUM_PARALLEL` și modelul potrivit.
- `scripts\ollama-launch.ps1` (pornit de `ollama-autostart.cmd`) detectează profilul la fiecare pornire, setează variabilele și preîncarcă modelul profilului (`ollama-warmup.ps1`).
- Extensia întreabă `127.0.0.1:17422/gpu` (poll la 10s + la fiecare analiză) și aplică automat modelul, Vision, mărimea imaginii, paralelismul și mărimea lotului; în plus, dacă Ollama e în curs de repornire la schimbarea dock-ului, cererile în zbor sunt reîncercate (2s / 5s / 8s).
- Dacă endpoint-ul nu răspunde (watcher-ul nu rulează), extensia folosește setările manuale din dashboard. Poți opri auto-detectarea din **Setări → Detectare automată hardware**.
- Pe laptop (4 GB), `gemma3:4b` rămâne modelul (mai precis la scam-uri decât `qwen2.5:3b`), dar fără Vision, cu context 2048 și o cerere pe rând, ca să încapă în VRAM.

### Performanță (RTX 3080 10 GB + gemma3:4b + Vision)

Măsurat pe această configurație:
- model încărcat 100% pe GPU (~3.3–3.5 GB VRAM cu context 4096 și 4 sloturi), RTX 3050 Ti rămâne liberă;
- ~1.0–1.6s per postare serial (text + imagine, model cald); ~2.0–3.2s per postare când rulează 4 în paralel;
- **throughput ~1.8 req/s la 4 paralel** vs ~1.0 req/s serial (12 cereri: 6.7s vs ~12s);
- un lot de 4 postări se analizează și se afișează împreună în **~2–3s** (o undă paralelă);
- postările din viewport rămân acoperite ~2–3s după ce Facebook le randează, cât se analizează lotul; restul timpului de încărcare este al Facebook-ului (TTFB ~4–4,5s, FCP ~4,5–5s măsurat identic cu extensia oprită);
- la pornire, `scripts\ollama-warmup.ps1` preîncărcă modelul cu același `num_ctx` ca extensia, ca prima postare să nu aștepte reload-ul modelului;
- pe laptop (profil simulat cu `FBGB_FAKE_PROFILE=laptop`): text-only `gemma3:4b`, 1 cerere pe rând, ~1.1–1.5s/postare pe 3080; pe 3050 Ti va fi mai lent, dar fără Vision (care pe 4 GB a fost măsurat ca inutilizabil — minute per postare).

Modele descărcate / recomandate:
- **`gemma3:4b`** (~3.5 GB VRAM — multimodal Vision; alegerea recomandată: rapid + analizează imaginea / cadrul video)
- **`qwen2.5:3b`** (~1.9 GB VRAM — doar text, fără Vision; fallback CPU / testare rapidă)
- Opțional, pe 10 GB VRAM: `qwen2.5vl:7b` (Vision mai bun, ~2× mai lent) sau `gemma3:12b` (mai precis, dar aproape umple VRAM-ul — doar cu `OLLAMA_NUM_PARALLEL=1..2`)

### Pornire automată la logon (Windows)

Rulează o dată (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

Creează două task-uri (AtLogOn, 20s/25s întârziere):
- **`FBGB-Ollama-AutoStart`** — rulează `scripts\ollama-autostart.cmd` → `ollama-launch.ps1` (profil GPU + `ollama serve`, repornit automat dacă iese sau când se schimbă dock-ul).
- **`FBGB-GpuWatch`** — `scripts\gpu-watch.ps1`: urmărește GPU-urile, expune `http://127.0.0.1:17422/gpu` și repornește Ollama la conectarea/deconectarea dock-ului.

Verificare rapidă: `http://127.0.0.1:11434/api/tags`, `http://127.0.0.1:17422/gpu`, plus `runtime\gpu-watch.log` și `runtime\gpu-profile.json`. Dezinstalare: `scripts\uninstall-autostart.ps1`.

Pentru pornire manuală: `scripts\start-ollama-cors.cmd` (apelează `ollama-launch.ps1`, deci detectează și el GPU-ul). Testare forțată a profilului: setează `FBGB_FAKE_PROFILE=laptop` (sau `dock` / `cpu`) înainte de a porni watcher-ul și launcher-ul.

---

## 2. Încărcarea extensiei în Helium Browser / Chrome

1. Deschide **Helium** (sau Chrome / Brave / Edge) și accesează `chrome://extensions`.
2. Activează **Developer mode** (colțul din dreapta sus).
3. Apasă **Load unpacked** (Încarcă extensie despachetată).
4. Selectează folderul `extension` din locul unde ai clonat proiectul (ex. `...\FBGB\extension`).
5. Fixează iconița **FBGB** în toolbar și deschide Facebook.

---

## 3. Teste automate

Proiectul nu are dependențe externe. Rulează testele cu Node.js:

```powershell
node --test tests/*.test.js
```

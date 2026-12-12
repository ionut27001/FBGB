# FBGB — AI Feed Guard pentru Helium / Chrome

Extensie Manifest V3 care filtrează în timp real postările de pe Facebook folosind un **model AI local** optimizat pentru **NVIDIA RTX 3050 Ti Laptop (4 GB VRAM)** prin **Ollama** (sau orice server compatibil OpenAI precum LM Studio / `llama.cpp`).

## Ce filtrează (cu toggles individuale)
- **Instigare la ură** — rasism, xenofobie, hărțuire, insulte, incitare la violență
- **Sentimente negative** — rage-bait, panică/clickbait senzaționalist (ex. „VINE URGIA!”), scandal, spam emoțional
- **Politică & Propagandă** — propagandă politică, cult al personalității, politicieni și partide RO fără substanță/raționament real (păstrează analizele argumentate)
- **Conținut generat cu AI** — texte tipic AI/ChatGPT, povești inventate emotive, imagini AI slop (opțional și multimodal)
- **Vânzări & Reclame** — postări sponsorizate (inclusiv blocare instant fără GPU), servicii comerciale / clinici, butoane CTA („Cumpără”), linkuri afiliate
- **Pagini & Grupuri recomandate** — widget-uri „Sugestii de grupuri”, „Pagini recomandate”, postări de la pagini/grupuri neurmărite („Urmărește” / „Înscrie-te”)

## Funcționalități
- **Popup rapid** cu switch ON/OFF, toggles pe fiecare categorie, selector mod afișare (`Banner` / `Ascunde` / `Blur`), status live Ollama și contoare.
- **Pagină dedicată („Postări filtrate & Setări”)** cu:
  - Istoric complet al postărilor filtrate (căutare, filtrare pe categorie, sortare, link direct spre postare, buton „Permite autorul” / „Blochează pagina”, export JSON).
  - Configurare model AI, preseturi pentru 4 GB VRAM, toggle analiză imagini (Vision), slider sensibilitate, filtre rapide (Sponsorizat, Recomandări, Politicieni RO fără diacritice), cuvinte-cheie, pagini blocate și whitelist autori.
  - **Test Live AI (Playground)** pentru testarea clasificării pe orice text.
- **Feed stabil (fără reordonare)**: cât timp o postare este în analiză, conținutul ei este acoperit, dar spațiul rămâne rezervat — feed-ul nu sare, nu clipește și nu se reordonează când sosesc verdictele. Când Facebook re-randează/inserează din nou o postare, verdictul se aplică instant din cache (fără flash și fără un nou apel AI).
- **CORS automat**: regula statică `declarativeNetRequest` elimină header-ul `Origin` pe cererile locale către `localhost` / `127.0.0.1`, evitând eroarea `403 Forbidden` din Ollama.

---

## 1. Setup Ollama & Modele pentru RTX 3050 Ti (4 GB VRAM)

Variabile de mediu recomandate (setate persistent în Windows User Environment):
- `OLLAMA_ORIGINS=*`
- `OLLAMA_FLASH_ATTENTION=1`
- `OLLAMA_KV_CACHE_TYPE=q8_0`

Modele descărcate / recomandate pentru 4 GB VRAM:
- **`qwen2.5:3b`** (~1.9 GB VRAM — implicit, foarte rapid pe text RO/EN)
- **`gemma3:4b`** (~3.3 GB VRAM — multimodal Vision: poate analiza și imagini/banere gen „VINE URGIA!” sau AI slop vizual)

Dacă vrei să pornești Ollama manual cu aceste opțiuni, poți folosi și scriptul `scripts\start-ollama-cors.cmd`.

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

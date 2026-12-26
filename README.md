# FBGB — AI Feed Guard pentru Helium / Chrome

Extensie Manifest V3 care filtrează în timp real postările de pe Facebook folosind un **model AI local** optimizat pentru **NVIDIA RTX 3050 Ti Laptop (4 GB VRAM)** prin **Ollama** (sau orice server compatibil OpenAI precum LM Studio / `llama.cpp`).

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
- **Încărcare în loturi („load more before showing”)**: postările noi sunt acoperite cu un placeholder discret (fără etichete FBGB), analizate în loturi de până la 10 (inclusiv un ecran în avans față de viewport), iar cele aprobate sunt afișate împreună abia după ce lotul e analizat; cele respinse rămân ascunse. Plasa de siguranță afișează lotul după max. 15s chiar dacă modelul e lent.
- **Fără etichete FBGB pe feed**: implicit nu se afișează nici „✓ FBGB · Curat”, nici „FBGB · analizează…”, nici bannerul — doar conținutul filtrat. (Se pot reactiva din Setări: „Indicator Analizează” / „Verdict badge”.)
- **Filtrare continuă la scroll**: feed-ul Facebook se derulează într-un container intern, deci extensia ascultă scroll-ul în faza de captură (pe orice container) + are o plasă de siguranță periodică — postările care apar la scroll sunt analizate și filtrate la fel ca prima pagină.
- **Ascundere automată pe Facebook (nativ)**: pentru fiecare postare filtrată, extensia apasă butonul nativ de ascundere al cardului (X-ul cu „Ascunde postarea de la …”) sau, dacă nu există, deschide meniul „···” și alege opțiunea nativă („Nu mă interesează” / „Ascunde postarea”). Dacă suprafața respectivă (ex. rezultatele căutării) nu oferă nicio opțiune de ascundere, postarea rămâne ascunsă local de extensie. Se poate opri din Setări.
- **CORS automat**: regula statică `declarativeNetRequest` elimină header-ul `Origin` pe cererile locale către `localhost` / `127.0.0.1`, evitând eroarea `403 Forbidden` din Ollama.

---

## 1. Setup Ollama & Modele pentru RTX 3050 Ti (4 GB VRAM)

Variabile de mediu recomandate (setate persistent în Windows User Environment):
- `OLLAMA_ORIGINS=*`
- `OLLAMA_FLASH_ATTENTION=1`
- `OLLAMA_KV_CACHE_TYPE=q8_0`

Modele descărcate / recomandate pentru 4 GB VRAM:
- **`qwen2.5:3b`** (~1.9 GB VRAM — foarte rapid pe text RO/EN; fără Vision)
- **`gemma3:4b`** (~3.3 GB VRAM — multimodal Vision: analizează și imaginea / cadrul video al postării; recomandat când vrei prinse reclamele „pharma” și AI slop vizual)

### Pornire automată la logon (Windows)

Rulează o dată (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

Creează task-ul `FBGB-Ollama-AutoStart` (AtLogOn, cu 20s întârziere) care rulează `scripts\ollama-autostart.cmd` — un wrapper ce repornește automat `ollama serve` dacă procesul iese sau se blochează. Verificare rapidă: `http://127.0.0.1:11434/api/tags`. Dezinstalare: `scripts\uninstall-autostart.ps1`.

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

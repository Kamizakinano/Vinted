# Guida: server gratuito + app sull'iPhone

Servono due servizi gratuiti, entrambi senza carta di credito:

| Cosa | Servizio | A cosa serve |
|---|---|---|
| Server | **Supabase** (piano Free) | database, screenshot, login |
| Sito | **GitHub Pages** | pubblica l'app su un indirizzo `https://…` |

Tempo totale: circa 15 minuti. Va fatto una volta sola.

---

## 1. Crea il server su Supabase

1. Vai su <https://supabase.com>, clicca **Start your project** e registrati (va bene anche "Continue with GitHub").
2. **New project**:
   - *Name*: `x2d-dmitrii`
   - *Database password*: generane una e salvala da parte (all'app non serve, ma tienila)
   - *Region*: **Central EU (Frankfurt)**, la più vicina all'Italia
   - clicca **Create new project** e aspetta un paio di minuti.
3. Nel menu a sinistra apri **SQL Editor**, poi **New query**. Incolla tutto il contenuto del file
   [`supabase/setup.sql`](supabase/setup.sql) e clicca **Run**. Deve comparire *Success*.

## 2. Blocca le iscrizioni e crea gli utenti

Così solo le persone che crei tu possono vedere i dati.

1. **Authentication → Sign In / Providers**: disattiva **Allow new users to sign up** e salva.
2. **Authentication → Users → Add user → Create new user**:
   inserisci email e password, spunta **Auto Confirm User** e conferma.
   Ripeti per ogni persona che deve usare l'app (es. anche Dmitrii).
   Tutti gli utenti vedono e modificano gli stessi dati del progetto.

## 3. Collega l'app al server

1. In Supabase apri **Project Settings → API Keys** (oppure il pulsante **Connect** in alto) e copia:
   - **Project URL**, del tipo `https://abcdefghijkl.supabase.co`
   - **anon public** key (o **publishable** key, `sb_publishable_…`). *Non* usare la `service_role` / `secret`.
2. Su GitHub apri il file [`config.js`](config.js), clicca la matita ✏️ e incolla i due valori tra gli apici:
   ```js
   window.X2D_CONFIG = {
     supabaseUrl: 'https://abcdefghijkl.supabase.co',
     supabaseAnonKey: 'eyJhbGciOi…',
   };
   ```
   Poi clicca **Commit changes**.

> La chiave *anon/publishable* è fatta apposta per stare nel browser e può essere pubblica:
> senza login con un utente creato da te non si legge né si scrive niente.

## 4. Pubblica l'app con GitHub Pages

1. L'app sta nel repository **x2d-dmitrii** (pubblico: GitHub Pages gratis funziona solo sui repository pubblici;
   i dati non sono nel repository, quindi restano privati).
2. Sul repository: **Settings → Pages**. In *Build and deployment* scegli
   **Source: Deploy from a branch**, **Branch: `main`**, cartella **`/ (root)`**, e clicca **Save**.
3. Dopo circa un minuto l'app è online su:
   **<https://kamizakinano.github.io/x2d-dmitrii/>**

## 5. Installa l'app sull'iPhone

1. Apri il link qui sopra con **Safari** (non con Chrome: su iPhone l'installazione funziona da Safari).
2. Fai il login con l'utente creato al punto 2.
3. Tocca il pulsante **Condividi** (il quadrato con la freccia in su), poi **Aggiungi alla schermata Home** → **Aggiungi**.
4. Sulla Home compare l'icona **X2D**: si apre a schermo intero come un'app e resta collegata
   (non devi rifare il login ogni volta).

Gli screenshot si aggiungono dal pulsante **sceglile**, che apre la libreria Foto o la fotocamera.

## 6. Hai già dei dati salvati in locale?

Prima di collegare il server, nella vecchia versione clicca **Backup** e salva il file.
Dopo il login sulla versione online clicca **Ripristina** e scegli quel file:
movimenti, link e screenshot vengono caricati sul server.

---

## Da sapere sul piano gratuito di Supabase

- **Limiti**: 500 MB di database e 1 GB di file (screenshot). Per questo uso bastano per anni:
  le immagini vengono già ridimensionate dall'app.
- **Pausa per inattività**: se per **7 giorni** nessuno apre l'app, Supabase mette in pausa il progetto.
  I dati **non si perdono**: entra nella dashboard di Supabase e clicca **Restore project**
  (ci vuole circa un minuto). Usando l'app almeno una volta a settimana non succede.
- Ogni tanto fai comunque un **Backup** dall'app: è un file unico con tutto dentro.

## Problemi frequenti

| Problema | Soluzione |
|---|---|
| "Email o password non corretti" | controlla l'utente in Authentication → Users (deve essere *Confirmed*) |
| "Impossibile caricare i dati" | il progetto Supabase potrebbe essere in pausa: vedi sopra |
| Le modifiche all'app non compaiono sull'iPhone | chiudi l'app dal multitasking e riaprila |
| Errore che parla di *relation "entries" does not exist* | non hai eseguito `supabase/setup.sql` (passo 1.3) |

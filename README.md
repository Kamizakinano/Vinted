# X2D Dmitrii · Entrate e Costi

Web app per tenere traccia delle entrate e dei costi del progetto **X2D Dmitrii**,
installabile sull'iPhone come un'app e con i dati su un server gratuito (Supabase).

👉 **Per metterla online e installarla: [GUIDA.md](GUIDA.md)**

## Funzioni

- **Movimenti**: entrate e costi con data, importo, descrizione, categoria e note.
- **Screenshot per ogni movimento**: dalla libreria Foto o dalla fotocamera su iPhone; trascina o incolla (`Ctrl+V`) da computer.
  Le immagini grandi vengono ridimensionate in automatico.
- **Link utili per ogni movimento** (annuncio, ricevuta, tracking…) e **link generali del progetto**.
- **Riepilogo**: entrate, costi, saldo e margine, filtrabili per anno o mese, tipo, categoria o testo.
- **Grafico mensile** con il saldo cumulato e i **costi per categoria**.
- **Esporta CSV** per Excel, **Backup / Ripristina** in un file JSON (screenshot inclusi).
- **Login**: accedono solo gli utenti creati da te; tutti vedono gli stessi dati, da qualsiasi dispositivo.
- **App per iPhone (PWA)**: "Aggiungi alla schermata Home" da Safari.

## Come funziona

| File | Contenuto |
|---|---|
| `index.html`, `style.css`, `app.js` | l'app |
| `config.js` | indirizzo e chiave pubblica del server Supabase |
| `supabase/setup.sql` | tabelle, permessi e archivio screenshot da creare su Supabase |
| `manifest.webmanifest`, `sw.js`, `icons/` | installazione come app |
| `vendor/supabase.js` | libreria ufficiale Supabase (MIT) |

Se `config.js` è vuoto l'app funziona lo stesso, ma salva i dati solo nel browser che stai usando.

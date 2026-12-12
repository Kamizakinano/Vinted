# X2D Dmitrii · Entrate e Costi

Web app per tenere traccia delle entrate e dei costi del progetto **X2D Dmitrii**.
Nessuna installazione, nessun server: sono tre file statici (`index.html`, `style.css`, `app.js`).

## Funzioni

- **Movimenti**: entrate e costi con data, importo, descrizione, categoria e note.
- **Screenshot per ogni movimento**: trascina le immagini, incollale con `Ctrl+V` oppure sceglile dal dispositivo.
  Le immagini grandi vengono ridimensionate in automatico. Toccando una miniatura la vedi a schermo intero.
- **Link utili per ogni movimento**: annuncio, ricevuta, tracking… con un'etichetta facoltativa.
- **Link del progetto**: una lista di link generali (negozio, fornitori, cartelle condivise…).
- **Riepilogo**: totale entrate, costi, saldo e margine, filtrabili per anno o mese, tipo, categoria o testo.
- **Grafico mensile** di entrate, costi e saldo cumulato, più la ripartizione dei costi per categoria.
- **Esporta CSV** (si apre in Excel) dei movimenti filtrati.
- **Backup / Ripristina**: un file JSON che contiene tutto, screenshot compresi.

## Come usarla

Apri `index.html` nel browser. Puoi anche pubblicarla gratis con GitHub Pages
(Settings → Pages → Deploy from branch).

I dati restano nel browser in cui li inserisci (IndexedDB) e non vengono inviati da nessuna parte.
Per spostarli su un altro dispositivo o per non perderli, usa **Backup** e poi **Ripristina**.

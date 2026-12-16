# Meetly

Web aplikacija u kojoj grupa prijatelja dogovara druženje: organizator predloži termine i mjesta, članovi označe dostupnost i glasaju, aplikacija izračuna najbolji termin, a potvrđeno druženje se jednim klikom doda u Google Calendar.

## Pokretanje


1. U pgAdminu napravi praznu bazu, npr. `meetly` (desni klik na *Databases* → *Create* → *Database*).
2. Kopiraj `.env.example` u `.env` i upiši podatke za svoju bazu (korisnik, lozinka, port). Za `SESSION_SECRET` upiši dugi nasumični niz, a naredba za to je zapisana u `.env.example`.
3. Instaliraj pakete:
   ```bash
   npm install
   ```
4. Napravi tablice i ubaci primjer podataka. **Pažnja:** naredba briše sve što je već u bazi.
   ```bash
   npm run db:setup
   ```
5. Pokreni aplikaciju (server se sam ponovno pokrene kad promijeniš kod):
   ```bash
   npm run dev
   ```
6. Otvori http://localhost:3000.

## Kako radi bodovanje

Svaki odgovor nosi bodove: *Can go* = 2, *Maybe* = 1, *Can't* = 0. Termin s najviše bodova je najbolji. Ako dva termina imaju jednako bodova, prednost ima onaj s više odgovora *Can go*, a ako je i to jednako, raniji termin. Kod je u `lib/voting.js` (`scoreTime`, `rankTimes`, `pickBestTimes`).

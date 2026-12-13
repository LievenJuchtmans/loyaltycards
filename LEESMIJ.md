# Loyalty Cards – web-app voor iPhone

Statische web-app (geen server, geen Google-diensten). Gegevens blijven op het toestel.
JSON-import/export is identiek aan de Android-app, dus bestanden zijn uitwisselbaar.

## Online zetten met GitHub Pages (gratis)
1. Maak een gratis account op github.com.
2. Klik rechtsboven op **+ > New repository**, naam bv. `cards`, kies **Public**, klik **Create repository**.
3. Klik **uploading an existing file** en sleep ALLE bestanden uit deze map (niet de map zelf) erin. Klik **Commit changes**.
4. Ga naar **Settings > Pages**, kies bij *Branch* `main` en `/ (root)`, klik **Save**.
5. Na 1-2 minuten staat de app op `https://<jouw-gebruikersnaam>.github.io/cards/`.

## Op de iPhone
Open het adres in **Safari**, tik op het deel-icoon en kies **Zet op beginscherm**.
Open de app daarna altijd via dat icoon. Na de eerste keer werkt hij ook offline.

Let op: de kaarten staan enkel in die app op dat toestel. Maak af en toe een export als back-up.

Barcodes lezen en maken: zxing-wasm (MIT-licentie, zie ZXING-WASM-LICENSE.txt).

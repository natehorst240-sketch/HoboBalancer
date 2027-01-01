# MicroVib II photo review

Keep this folder and photos.js beside flight.html. The page loads engine.js on first scan. It runs a WebAssembly worker in the browser with bundled English data. Images stay in memory locally. Only reviewed readings enter normal draft storage. No photos are stored in backups. Camera capture depends on browser support. Use JPEG or PNG if the phone format cannot be decoded.

Use **Import photos** for a batch from one flight or the camera beside a row. Rotate sideways images and crop to the complete LCD, keeping the task label. Each scan must be checked against the original flight and instrument. Remove ambiguous images and retake. Repeated targets must be resolved manually. Ground requires a separate condition choice. The photo button beside a copied value works until that input changes or the worksheet redraws.

- Solution readings require a recognized task, solution heading and a complete IPS and phase line immediately following VIBRATION PROBLEM. The reader expects three decimals for IPS and one for degrees. It ignores adjustment text. Two OCR passes on different contrast settings must match, with word confidence of at least 85. These are heuristic filters. Both passes can still make the same error.
- For tracking, confirm the condition, displayed units, symmetric scale and displayed peak-to-peak spread. RPM is for review only. Tap the two corners of the graph just inside the border. Each column must contain one distinct dark horizontal band. Check the orange overlays and blade order. The estimated spread must match the displayed spread within 0.011 display units. This is a consistency check, not calibration. Use only straight, square-on images. Perspective, glare and swapped columns can invalidate heights even if the spread matches.
- The importer does not link runs, infer flight identity, change phase conventions or record suggested adjustments. No field accuracy or aircraft use has been validated.

## Rebuilding the local engine

The generated file bundles Tesseract.js 6.0.1, tesseract.js-core 6.1.2 (LSTM WebAssembly) and English 4.0.0_best_int from @tesseract.js-data/eng 1.0.0. Tesseract and its language data are Apache-2.0. See the accompanying license files and third-party notices. The data URL fragment keeps the worker's appended model filename outside the encoded data. No CDN is required.

From this directory with Node and npm installed, run

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" --ignore-scripts tesseract.js@6.0.1 tesseract.js-core@6.1.2 @tesseract.js-data/eng@1.0.0
NODE_PATH="$deps/node_modules" node build.cjs
```

Run ../tests/06-photo-review.js with Playwright and Chromium. Set FLIGHT_URL to the served flight.html address if local file navigation is restricted. The smoke test uses real OCR on generated text. Remaining cases use controlled OCR output including a synthetic track chart. Test on representative instrument photographs before relying on any readings.

# Armata parity worker v1

This is a stateless compatibility service for the private t1 staging environment. It runs only the 24 fixed cases in data/cases.json. The package includes one untrained v7 specialist save (H seed 17713, generation zero) and a pinned engine. No training, arbitrary order, runtime download or remote administration endpoint is included.

## Source build

Use a clean checkout at the supplied commit, Node v24.14.0 and the lockfile. The release archive provides offline inputs separately from Git. Verify its announced SHA-256 and inspect it before extracting into a private staging directory. Use an unprivileged build account. On Linux x86-64 verify the included Node executable against the official Node distribution if desired. The release builder verifies its binary SHA-256. The official node-v24.14.0-linux-x64.tar.gz SHA-256 is dbf5b8665dec15e59e6359a517fefb47b23fdb9152d8def975b9bca3dfc6d355.

    (cd "$INPUT" && sha256sum -c SHA256SUMS)
    npm ci --ignore-scripts
    node --test scripts/parity/worker.test.mjs
    node scripts/parity/build.mjs "$INPUT" "$OUTPUT"
    diff "$INPUT/SHA256SUMS" "$OUTPUT/SHA256SUMS"
    cd "$OUTPUT"
    sha256sum -c SHA256SUMS
    ./node worker.mjs --self-test

INPUT is the extracted archive root. OUTPUT must be a new directory. Run dependencies are bundled. Only the build machine needs npm. The reference file in the archive is the Mac result and must be preserved for comparisons. Each row in SHA256SUMS covers one regular file other than SHA256SUMS itself. Inspect any mismatch before proceeding. No service installation or startup happens during a build.

## Test protocol

The 12 distinct terrains cover four small, four medium and four large maps. Each pair uses the same seed and terrain with two different native preparations, a Phalanx duel and the built-in hard AI. West uses US, Europe, Russia, US within each size. The saved Eastern network input refers to the Russian roster. East uses Russia. Funding is equal. The 1,200 second scale is a model input. Only a game result can complete a case. A 30 minute wall timeout fails the request.

Each case has a request object ready to POST unchanged. Results must match the corresponding data/reference.json entry exactly after dropping wallMs and peakRssBytes. Compare parsed objects, retaining array order. The order hash covers UTF-8 JSON lines of [tickBeforeStep, orders] for non-empty order batches. The 600 tick checkpoints and final digest come from the engine. Memory is peak RSS of the isolated game process, excluding the listener. Stop at the first mismatch and identify the first differing checkpoint. A mismatch is a failed parity check even if scores agree.

The --self-test command plays the shortest reference by tick count and exits. The --verify-all command runs all 24 serially, exits on the first divergence and does not open a port. For the approved bridge test, run the suite serially, then with two concurrent games if memory permits, then repeat after a restart. Keep the three reports separate. Verify the service responds to status within one second during games. Do not proceed to other servers on the basis of the local self-test.

## Service

Run ./node worker.mjs from a read-only release as a dedicated unprivileged account. Use a private temporary directory. No outbound network access is required. Restrict ingress to the bridge. The listener uses TLS 1.3 and requires a client certificate signed by the dedicated coordinator CA. Keep all key material outside the release. Start with a 4 GiB memory cap, no swap, low CPU priority, four cores maximum and capacity one. Each accepted battle forks the same Node executable for a single local game with an empty environment, a fixed bundle path and IPC. No shell is involved.

| Variable | Meaning |
| --- | --- |
| ARMATA_WORKER_HOST | Required private IPv4 address, loopback for tests |
| ARMATA_WORKER_PORT | 8444 by default |
| ARMATA_WORKER_CERT | Server certificate chain path |
| ARMATA_WORKER_KEY | Server private key path |
| ARMATA_WORKER_CLIENT_CA | Dedicated coordinator CA path |
| ARMATA_WORKER_DATA | Absolute path to read-only data, defaults to data beside worker.mjs |
| ARMATA_WORKER_CAPACITY | 1 by default, 2 maximum |

GET /v1/status returns the source commit, contract and Node versions, hashes of the WASM engine, glue, decoder, maps and save, capacity and current busy count. POST /v1/battle accepts application/json up to 1 MiB. Use the bridge for idempotency, async polling and streaming. There are no sessions. Disconnecting does not cancel a game.

The error body has the shape {"error":{"code":"busy","message":"Worker at capacity"}}. Codes 400 invalid_json, invalid_request or unsupported_version, 404 not_found, unknown_map or unknown_save, 405 method_not_allowed, 413 payload_too_large, 415 unsupported_media_type and 422 incompatible_map all precede execution. A 429 busy permits retry in five seconds. A 500 simulation_failed or 504 battle_timeout never provides a partial result.

## Reference maintenance on Mac

For this pinned build the supplied inputs suffice. To reproduce reference games, copy data to .tnn/parity/data and use the bundled battle.mjs and observation.mjs alongside a copy of scripts/parity/jobs.mjs in .tnn/parity. Run node scripts/parity/reference.mjs 4 from the checkout root. Use a fresh workspace for a new release. The generator caches completed games by case manifest and code fingerprint. For a new map generation run node --conditions=react-server --import tsx scripts/parity/prepare.ts PATH_TO_FIXED_SAVE with the pinned Mac CLI in vendor/armata-sim. Engine updates require explicit new pins, new maps, new references and a full parity rerun.

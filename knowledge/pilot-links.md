# Pilot communication in Armata

In **Training → Settings → Unit links**, choose **Off**, **Peers** or **Specialists**. Open **Network** to inspect the inputs and raw outputs of a unit or the commander. A nonzero output is a proposed message. The inbox shows what actually arrived after routing and filtering. These values can influence the next decision. They never issue game orders directly.

The native Armata seat owns the messages for one faction in one match. Scripted decisions and expert overrides do not transmit. Each one-second pilot decision uses the preceding decision's messages. Peers are the two nearest other neural pilots by distance at transmission, with lower unit ID breaking ties. Dead, embarked and refunded units are removed before delivery. New pilots join after their first decision.

| Unit output | Peers | Specialists | Context filter |
| --- | --- | --- | --- |
| Signed signal | Two nearest | Two nearest | Always |
| Help | Two nearest | Two nearest | Hit or outnumbered |
| Attack together | Two nearest | Two nearest | Identified enemy and nearby ally |
| Scout | Two nearest | Two nearest | Near an objective outside friendly control without a hit or identified enemy |
| AA cover | Two nearest | Closest air defence pilot | Identified helicopter or aircraft |
| Artillery | Two nearest | Closest artillery pilot | Identified ground enemy |

Context uses the side's identified enemies within 600 m and friends and objectives within 200 m. Raw bypasses those checks. A receiver reads the mean signed signal and the strongest positive request of each kind, with the sender's across and ahead offsets in the receiver's team frame (km, clipped to ±1). Equal strengths use the lowest sender ID. The commander samples the maximum AA and artillery requests every five seconds from the prior pilot step, even when that specialist is absent. Off zeros all incoming links. There is no carry-over if the request stops.

## Compatibility

Save version 7 appends 16 unit inputs, 6 outputs after the original 12 actions, and 2 commander inputs. The commander still assigns zones and stances. Version 6 imports keep their settings, training history and best networks. Missing link settings default to Off. Existing networks get zero new rows and columns on load. Older clients cannot play version 7. Rebuild the browser workers with `npm run lab:build` after changing the layout.

## Local experiment

Keep a separate copy of the original export. Start once from a complete pre-link Armata save with the original hidden size. The optional context seed gives the new requests a starting intensity of 0.6 and the signed channel a connection to the first hidden neuron. Existing action weights and all new receiving weights are unchanged. This lets the receivers learn without waiting for simultaneous mutations on both ends. Resume from the output without the seed flag.

```sh
npm run lite:train -- --from .tnn/base.json --out .tnn/linked.json \
  --seed-links context --workers 8 --generations 20 --finalists 5 \
  --set '{"config":{"links":"specialists","filterRequests":true,"population":8,"opponent":"pool","pool":["ai:hard","phalanx","battery","sentinel"],"evalMaps":2,"evalEvery":5,"duration":1200,"funding":"equal","armies":["us"],"maps":32,"keepBest":true}}'
```

Freeze a single checkpoint before comparing modes. Reuse the same engine, army, funding, opponent, duration and map seeds. Either saved side accepts a link override. A smoke check uses two maps.

```sh
for mode in off peers specialists; do
  npm run lite:duel -- --west file:.tnn/frozen.json --west-links "$mode" \
    --east ai --difficulty hard --funding equal --maps 301,302 --duration 1200 --workers 2
done
```

Reserve fresh maps for confirmation. Compare paired wins, losses and score margins. Check purchases as a kind never fielded gets no training signal. A repeated evaluation marked “judged at” is a prior result.

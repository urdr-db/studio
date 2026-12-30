# Which servers each Studio release works with

Studio talks to the server over the Ratatoskr protocol with the TypeScript client from the database repository. A Studio release is built and tested against one database commit (`core/`), and works with the servers listed here. Newer servers keep older requests working within a major version, so the upper bound is open unless a row says otherwise.

| Studio | Built against | Works with servers |
|---|---|---|
| 0.9.0 | database 0.7.1 | 0.5.2 and later; checking the indexes (Browse > Check indexes) needs 0.7.0, the server's health 0.6.0 |
| 0.8.0 | database 0.7.0 | 0.5.2 and later; checking the indexes (Browse > Check indexes) needs 0.7.0, the server's health 0.6.0 |
| 0.7.0 | database 0.6.0 | 0.5.2 and later; the server's health (Logs > Metrics and the warning on Home) needs 0.6.0 |
| 0.6.1 | database 0.5.2 | 0.5.2 and later 0.5.x |
| 0.6.0 | database 0.5.2 | 0.5.2 and later 0.5.x |

When a Studio change starts using a request or field that older servers lack, raise the lower bound in the next row.

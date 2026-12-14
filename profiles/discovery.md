# Discovery · First Signal 0.1

Implement [Core](../SPECIFICATION.md) with the following two operations from [Discover Features 2.0](https://didcomm.org/discover-features/2.0/). The fixture is intentionally closed so two implementations can compare results. No negotiation or execution follows automatically.

## Question and disclosure

The plaintext is a UTF-8 JSON object. The following complete shapes use substitution tokens. Replace A and B with the caller and desk DIDs, Q and R with fresh independent unpredictable 16-byte IDs encoded in canonical unpadded base64url, and the sample realm and seconds with local values. All shown fields are required. Additional fields, other query patterns and unsolicited disclosures are outside this draft and MUST be rejected by the fixture receiver.

```json
{"id":"Q","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/queries","from":"A","to":["B"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","body":{"queries":[{"feature-type":"protocol","match":"https://example.invalid/*"}]}}
```

```json
{"id":"R","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/disclose","from":"B","to":["A"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","thid":"Q","body":{"disclosures":[{"feature-type":"protocol","id":"https://example.invalid/echo/1.0"}]}}
```

For the mandatory test family a peer MUST support parsing the echo disclosure above and the empty alternative `{"disclosures":[]}`. An empty disclosure is a valid response. It says nothing about undisclosed services. Applications may agree separately on another family. The experimental public greeting is an [application example](../demo/README.md) outside these fixtures.

## Matching an answer

The caller MUST enforce the Core correlation rules using the pending query on this exchange. Reject a query carrying a thread reference or an answer without one. The receiving desk MUST sign its own disclosure. A matching signature authenticates the statement. It cannot guarantee that an operation is available.

[Signed examples](../conformance/vectors.json) · [Try a reader](../conformance/README.md)

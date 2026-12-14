# HTTPS · First Signal 0.1

This direct binding carries one [Discovery](discovery.md) exchange. The caller MUST have an independently trusted, exact HTTPS endpoint for the contact, including the route. Require certificate and host verification. The caller only needs outbound connectivity. The desk needs a reachable endpoint, which a provider may host.

POST one envelope to the exact pinned HTTPS route with Content-Type and Accept both `application/didcomm-signed+json`. Require a 200 reply of that type. For these fixtures require the literal lowercase media type without parameters. Limit each request and response body to 4,096 bytes before parsing. Do not follow redirects. Authenticate the endpoint before disclosing a message. A missing or invalid answer leaves the outcome unknown. A caller may retry the original bytes within the deadline after confirming the same authority. After expiry, issue a new request under a fresh ID. Operators can read the plaintext. Do not send confidential content.

Both directions MUST use one decimal Content-Length field with no leading zero, a value between 1 and 4096, exactly one Content-Type and no content or transfer encoding. Require one Accept on requests. Reject inconsistent framing, truncated data and invalid UTF-8 before invoking the reader. Use finite timeouts. A different binding must specify its own framing, contact and retry behavior.

[Loopback example](../examples/trial.py) · [Failure tests](../research/README.md)

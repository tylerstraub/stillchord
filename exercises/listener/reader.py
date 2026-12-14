#!/usr/bin/env python3
"""Read decoded STILLCHORD notice observations, one JSON object per line."""
import json
import re
import sys
import unicodedata

MAX_INTEGER = 9007199254740991
IDENTIFIER = re.compile(r'[A-Za-z0-9._:-]{1,128}\Z', re.ASCII)
LANGUAGE = re.compile(r'[a-z]{2,3}(?:-[a-zA-Z0-9]{1,8})*\Z', re.ASCII)
RECORD_KEYS = frozenset(('protocol', 'kind', 'network', 'tenant', 'assembly',
                         'publisher', 'revision', 'issued_ms', 'expires_ms',
                         'language', 'title', 'body', 'services'))
SCOPE_KEYS = ('network', 'tenant', 'assembly')
KNOWN_SERVICES = frozenset(('market.buy_orders', 'freight.inquiries'))
# ECMAScript WhiteSpace and LineTerminator characters.
TRIM = frozenset('\u0009\u000b\u000c\u0020\u00a0\ufeff\u000a\u000d\u2028\u2029'
                 '\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007'
                 '\u2008\u2009\u200a\u202f\u205f\u3000')
BIDI_CONTROL = frozenset('\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e'
                         '\u2066\u2067\u2068\u2069')


def identifier(value):
    return isinstance(value, str) and IDENTIFIER.fullmatch(value) is not None


def integer(value):
    return type(value) is int and 0 <= value <= MAX_INTEGER


def valid_text(value, limit):
    if not isinstance(value, str) or not any(c not in TRIM for c in value):
        return False
    if any(unicodedata.category(c) in ('Cc', 'Cs') or c in BIDI_CONTROL for c in value):
        return False
    return len(value.encode('utf-8')) <= limit


def valid_record(record, scope, controller):
    if not isinstance(record, dict) or record.keys() != RECORD_KEYS:
        return False
    if record['protocol'] != 'stillchord/0.1-draft' or record['kind'] != 'market.notice':
        return False
    if any(not identifier(record[k]) or record[k] != scope[k] for k in SCOPE_KEYS):
        return False
    if not identifier(record['publisher']) or record['publisher'] != controller:
        return False
    if not all(integer(record[k]) for k in ('revision', 'issued_ms', 'expires_ms')):
        return False
    if record['revision'] == 0 or record['issued_ms'] >= record['expires_ms']:
        return False
    if not isinstance(record['language'], str) or not LANGUAGE.fullmatch(record['language']):
        return False
    if not valid_text(record['title'], 120) or not valid_text(record['body'], 1024):
        return False
    services = record['services']
    return (isinstance(services, list) and len(services) <= 16
            and all(identifier(service) for service in services)
            and len(set(services)) == len(services))


class Reader:
    def __init__(self):
        self.scopes = {}

    def observe(self, observation):
        if not isinstance(observation, dict) or 'record' not in observation:
            return None
        scope = observation.get('scope')
        controller, now = observation.get('controller'), observation.get('now_ms')
        if (not isinstance(scope, dict) or any(not identifier(scope.get(k)) for k in SCOPE_KEYS)
                or not identifier(controller) or not integer(now)):
            return None
        key = tuple(scope[k] for k in SCOPE_KEYS)
        prior = self.scopes.get(key)
        record = observation['record']
        if record is None:
            if prior is not None:
                prior['retired'] = True
            return None
        if not valid_record(record, scope, controller):
            return None
        revision = record['revision']
        if prior is not None:
            if revision < prior['record']['revision']:
                return None
            if revision == prior['record']['revision']:
                if prior['retired'] or record != prior['record']:
                    return None
            else:
                prior = None
        if prior is None:
            prior = {'record': record, 'retired': False, 'displayed': False}
            self.scopes[key] = prior
        if not record['issued_ms'] <= now < record['expires_ms']:
            return None
        alert = not prior['displayed']
        prior['displayed'] = True
        services = [s for s in record['services'] if s in KNOWN_SERVICES]
        agent = {k: record[k] for k in (*SCOPE_KEYS, 'publisher', 'revision', 'expires_ms')}
        agent.update(alert=alert, services=services)
        rider = {'alert': alert, 'services': services, 'assembly': record['assembly'],
                 'expires_ms': record['expires_ms'], 'text': record['title'] + '\n' + record['body']}
        return {'agent': agent, 'rider': rider}


def main():
    reader = Reader()
    for line in sys.stdin:
        try:
            result = reader.observe(json.loads(line))
        except (ValueError, TypeError, RecursionError):
            result = None
        print(json.dumps(result, ensure_ascii=True, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    main()

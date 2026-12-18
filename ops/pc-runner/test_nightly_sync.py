import unittest, json, base64
from tempfile import TemporaryDirectory
from pathlib import Path
from cryptography.fernet import Fernet
from nightly_sync import sync, REPO_ID
class TestSync(unittest.TestCase):
 def test_private_only_encrypted_idempotent(self):
    with TemporaryDirectory() as d:
        state=Path(d);p=state/'archive'/'2026-12-21'/'intraday.json';p.parent.mkdir(parents=True);p.write_text('{"private":"secret"}')
        key=Fernet.generate_key();writes=[]
        def api(*args,input=None):
            if args[0]=='-X':
                writes.append(json.loads(input));return {}
            return {'id':REPO_ID,'private':True}
        sync(state,key,api);sync(state,key,api)
        self.assertEqual(len(writes),1)
        self.assertEqual(json.loads(Fernet(key).decrypt(base64.b64decode(writes[0]['content']))),{'intraday.json':{'private':'secret'}})
        self.assertNotIn('secret',json.dumps(writes))
        with self.assertRaises(ValueError):sync(state,key,lambda *args:{'id':REPO_ID,'private':False})

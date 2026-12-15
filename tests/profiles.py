"""New process per action, no network or operator profiles."""
import json, os
import subprocess
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory() as directory:
    def run(who, command, data=None, reject=False):
        root=Path(directory)/who
        state=root/'state.bin'
        before=state.read_bytes() if reject and state.exists() else None
        proc=subprocess.run([os.getenv('STILLCHORD_BIN','target/debug/stillchord'),root,command],
            capture_output=True,input=json.dumps(data).encode())
        if reject:
            assert proc.returncode!=0,(who,command)
            assert not proc.stdout
            if before is not None: assert state.read_bytes()==before
            return
        assert proc.returncode==0,(who,command,proc.stderr)
        return json.loads(proc.stdout)

    keys={x:run(x,'init')['identity'] for x in 'abcd'}
    run('a','init',reject=True)
    offer=run('a','create')['offer']
    assert run('a','invite')==offer
    b,c,d=[run(x,'card',offer) for x in 'bcd']
    run('a','add',dict(d,identity=b['identity']),True)
    first=run('a','add',b)
    run('d','join',first,True)
    run('b','join',first)
    run('b','add',c,True)
    run('a','add',b,True)
    second=run('a','add',c)
    run('b','open',second)
    run('c','join',second)
    for x in 'abc':
        assert set(run(x,'status')['members'])==set(keys[y] for y in 'abc')
    m=run('a','seal',{'text':'private fixture'})
    run('b','open',{'frame':m['frame'][:-5]+'AAAAA'},True)
    assert run('b','open',m)=={'sender':keys['a'],'text':'private fixture','v':1,'type':'broadcast','id':m['id']}
    for bad in [None,keys['a'],keys['d'],'unknown']:
        run('a','seal',{'to':bad,'text':'test'},True)
    run('a','seal',{'text':'test','sender':keys['b']},True)
    run('a','seal',{'text':'test','v':2},True)
    run('a','seal',{'text':'x'*8193},True)
    directed=run('a','seal',{'text':'check','to':keys['b']})
    assert run('c','open',directed)=={'ignored':True}
    assert run('b','open',directed)['type']=='hail'
    run('b','open',m,True)
    rem=run('a','remove',c)
    run("a","add",c,True)
    run('b','open',rem)
    post=run('b','seal',{'text':'after'})
    run('c','open',post,True)
    assert run('a','open',post)['text']=='after'
    assert run('c','open',rem)['removed']
    run('c','seal',{'text':'denied'},True)
    run('b','open',rem,True)
    file=Path(directory)/'a'/'state.bin'
    file.write_bytes(file.read_bytes()[:-1])
    run('a','status',reject=True)
    print("PASS independent profiles, restart, wrong key, replay, tamper, removal, broken snapshot")

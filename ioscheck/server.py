import http.server,json,subprocess,sys,os,re
UDID=sys.argv[1]; os.makedirs('out',exist_ok=True); n=0
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory='site',**k)
    def log_message(s,*a): pass
    def do_POST(s):
        global n
        o=json.loads(s.rfile.read(int(s.headers['Content-Length'])) or '{}')
        if s.path.startswith('/done'): open('out/done-'+s.path.split('tag=')[1],'w').write('1')
        else:
            n+=1; open('out/results.jsonl','a').write(json.dumps(o)+'\n')
            if o['tag']=='pics' and (o.get('shot') or o['problems']):
                f='out/%s-%03d-%s.png'%(o['tag'],n,re.sub(r'\W+','_',o['name']))
                try: subprocess.run(['xcrun','simctl','io',UDID,'screenshot',f],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
                except subprocess.TimeoutExpired: open('out/results.jsonl','a').write(json.dumps({'tag':o['tag'],'name':'(picture took over 20 s)','problems':[]})+'\n')
        s.send_response(200); s.end_headers(); s.wfile.write(b'ok')
http.server.ThreadingHTTPServer(('127.0.0.1',8123),H).serve_forever()

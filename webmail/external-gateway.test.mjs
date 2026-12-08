import { afterEach, describe, expect, it, vi } from 'vitest';
import gateway from './worker.ts';

const origin = 'https://mail.veyro.dk';
const upstream = 'https://post.veyro.dk/webmail-api';
const slot = 'ab'.repeat(16);
const second = 'cd'.repeat(16);
const external = '__Host-veyro_external';
const verifier = '__Host-veyro_oauth';
const company = '__Host-veyro_session';
const session = 'S'.repeat(48);
const proof = 'P'.repeat(43);
const state = slot + '.' + 'N'.repeat(43);
const scope = '/e/' + slot;
const attrs = '; Secure; HttpOnly; Path=/; SameSite=Lax';
const expires = '; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0' + attrs;
const cookies = [company + '=default-company', company + '_' + slot + '=secondary-company', external + '_' + slot + '=' + session,
  external + '_' + second + '=' + 'T'.repeat(48), verifier + '_' + slot + '=' + proof, verifier + '_' + second + '=' + 'Q'.repeat(43)].join('; ');

function setup(handler, enabled = '1', bindings = {}) {
  const backend = vi.fn(handler ?? (() => Response.json({ok:true})));
  vi.stubGlobal('fetch', backend);
  const assets = vi.fn(() => new Response('fixture'));
  const config = {WEBMAIL_ENABLED:enabled, VEYRO_MAIL_ORIGIN_TOKEN:'fixture-token', ASSETS:{fetch:assets}, ...bindings};
  const request = (path, init = {}) => gateway.fetch(new Request(new URL(path, origin), init), config);
  return {request, backend, assets};
}
function write(extra = {}) {
  return {method:'POST', headers:{Origin:origin, 'Content-Type':'application/json','X-CSRF-Token':'test-csrf', Cookie:cookies, ...extra},body:'{}'};
}
function providerReply(location, ...values) {
  const headers = new Headers({Location:location});
  for (const value of values) headers.append('Set-Cookie', value);
  return new Response(null, {status:302, headers});
}
function callback(provider = 'google', params = {state, code:'4/fixture+code'}) {
  return '/external/callback/' + provider + '?' + new URLSearchParams(params);
}

function machineCookies(headers) {
  const entries = (headers.get('Cookie') || '').split('; ').filter(Boolean).map(pair => pair.split(/=(.*)/s).slice(0,2));
  return Object.fromEntries(entries.map(([name, value]) => [name, name.startsWith('veyro_')
    ? JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) : value]));
}

afterEach(() => vi.unstubAllGlobals());

describe('External mailbox gateway', () => {
  it('discovers public external slots only when their session cookie exists', async () => {
    const {request,backend} = setup();
    const discover = Cookie => request('/api/browser-accounts',{headers:{Cookie}}).then(r => r.json());
    expect(await discover(cookies)).toEqual({slots:['default',slot],externalSlots:[slot,second]});
    expect(await discover(verifier + '_' + slot + '=' + proof)).toEqual({slots:[]});
    expect(await discover(external + '=' + session + '; ' + external + '_' + slot + '=malformed')).toEqual({slots:[]});
    expect(backend).not.toHaveBeenCalled();
  });

  it('binds push operations to the authenticated mailbox and requires CSRF on changes and status lookups', async () => {
    const {request, backend} = setup();
    for (const [prefix, cookie] of [
      ['', company + '=default-company'],
      ['/u/' + slot, company + '=secondary-company'],
      [scope, external + '=' + session],
    ]) {
      const expected = upstream + (prefix === scope ? '/api/external/push' : '/api/push');
      const path = prefix + '/api/push';
      expect((await request(path)).status).toBe(401);
      const spoof = {'X-Veyro-Push-Mailbox':'/u/' + second + '/'};
      expect((await request(path + '?mailbox=other', {headers:{Cookie:cookies,...spoof}})).status).toBe(200);
      expect(backend.mock.lastCall[0]).toBe(expected);
      expect(backend.mock.lastCall[1].headers.get('X-Veyro-Push-Mailbox')).toBe(prefix + '/');
      for (const action of ['subscribe','status','unsubscribe']) {
        const route = path + '/' + action;
        expect((await request(route, write({Cookie:''}))).status).toBe(401);
        expect((await request(route, write({'X-CSRF-Token':''}))).status).toBe(403);
        expect((await request(route, write({Origin:'https://example.invalid'}))).status).toBe(403);
        expect((await request(route, write(spoof))).status).toBe(200);
        const [url, init] = backend.mock.lastCall;
        expect(url).toBe(expected + '/' + action);
        expect(init.headers.get('Cookie')).toBe(cookie);
        expect(init.headers.get('X-Veyro-Push-Mailbox')).toBe(prefix + '/');
      }
    }
  });

  it('uses the external session only for mail, sends through the large-body origin path, and preserves account boundaries', async () => {
    const {request,backend,assets} = setup((url) => url.includes('/attachments/')
      ? new Response('file',{headers:{'Content-Disposition':'attachment; filename="fixture"'}}) : Response.json({ok:true}));
    expect((await request(scope + '/', {headers:{Cookie:cookies}})).status).toBe(200);
    expect(new URL(assets.mock.lastCall[0].url).pathname).toBe('/inbox.html');
    expect(assets.mock.lastCall[0].headers.has('Cookie')).toBe(false);
    const headers = {Cookie:cookies, 'X-Veyro-Mail-External':'1','X-Veyro-Mail-Slot':second, Authorization:'ignore', 'CF-Connecting-IP':'192.0.2.1'};
    for (const path of ['/api/session','/api/folders','/api/messages?folder=SU5CT1g','/api/messages/1.2','/api/messages/1.2/attachments/1']) {
      const result = await request(scope + path,{headers});
      expect(result.status).toBe(200);
      const [url, init] = backend.mock.lastCall;
      expect(url).toBe(upstream + path.replace('/api/','/api/external/'));
      expect(init.headers.get('Cookie')).toBe(external + '=' + session);
      expect(init.headers.get('X-Veyro-Client-IP')).toBe('192.0.2.1');
      expect(init.headers.has('X-Veyro-Mail-External')).toBe(false);
      expect(init.headers.get('X-Veyro-Mail-Slot')).toBe(slot);
      expect(init.headers.has('Authorization')).toBe(false);
      if (path.includes('/attachments/')) expect(result.headers.get('Content-Disposition')).toContain('attachment;');
    }
    const action = '/api/messages/1.2/action?folder=SU5CT1g';
    expect((await request(scope + '/api/messages/1.2',{headers:{...headers,Origin:'https://other.invalid'}})).status).toBe(403);
    expect((await request(scope + action,write())).status).toBe(200);
    expect(backend.mock.lastCall[0]).toBe(upstream + action.replace('/api/','/api/external/'));
    expect((await request(scope + '/api/send', write({'Idempotency-Key':'fixture-send-id-1234','Content-Length':String(2**19),'X-Veyro-Mail-External':'spoof'}))).status).toBe(200);
    expect(backend.mock.lastCall[0]).toBe(upstream + '/api/send');
    expect(backend.mock.lastCall[1].headers.get('X-Veyro-Mail-External')).toBe('1');
    expect(backend.mock.lastCall[1].headers.get('X-Veyro-Mail-Slot')).toBe(slot);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(external + '=' + session);
    expect(backend.mock.lastCall[1].headers.get('Idempotency-Key')).toBe('fixture-send-id-1234');
    expect((await request(scope + '/api/send',write({Cookie:company + '=company'}))).status).toBe(401);
    expect((await request(scope + '/api/send',write({Origin:'https://other.invalid'}))).status).toBe(403);
    expect((await request(scope + '/api/send',write({'Content-Length':String(24*1024*1024+1)}))).status).toBe(413);
    expect((await request('/api/send',write({'X-Veyro-Mail-External':'1'}))).status).toBe(200);
    expect(backend.mock.lastCall[1].headers.has('X-Veyro-Mail-External')).toBe(false);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(company + '=default-company');
    expect((await request('/u/' + slot + '/api/session',{headers})).status).toBe(200);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(company + '=secondary-company');
  });

  it('exposes configured OAuth providers to signed-out external slots without mailbox cookies', async () => {
    const {request,backend} = setup(() => Response.json({google:false,microsoft:true, extra:'private'},
      {headers:{'Set-Cookie':external+'='+session+attrs}}));
    for (const Cookie of ['', cookies]) {
      const result = await request(scope + '/api/providers', {headers:{Cookie}});
      expect(await result.json()).toEqual({google:false,microsoft:true});
      expect(result.headers.has('Set-Cookie')).toBe(false);
      expect(backend.mock.lastCall[0]).toBe(upstream+'/api/external/providers');
      expect(backend.mock.lastCall[1].headers.has('Cookie')).toBe(false);
      expect(backend.mock.lastCall[1].headers.get('X-Veyro-Mail-Slot')).toBe(slot);
    }
    expect((await request(scope+'/api/providers',write())).status).toBe(405);
    expect((await request('/api/providers')).status).toBe(404);
    expect((await request('/u/'+slot+'/api/providers')).status).toBe(404);
  });

  it('keeps company, AI, organization and organizer capabilities outside external routes', async () => {
    const {request,backend} = setup();
    for (const path of ['/administration','/team','/api/admin/organizations','/api/team/bootstrap','/api/ai/connections',
      '/api/scheduled','/api/password','/api/recovery/request','/api/subscriptions','/api/messages/1.2/snooze','/api/browser-accounts',
      '/ai','/mcp','/download','/external/callback/google','/api/external/session']) {
      for (const method of ['GET','POST']) expect((await request(scope + path,{method})).status).toBe(404);
    }
    expect((await request('/e/' + slot.toUpperCase() + '/api/login',write())).status).toBe(404);
    expect((await request(scope + '/api/login')).status).toBe(405);
    expect((await request(scope + '/api/session',write())).status).toBe(405);
    expect(backend).not.toHaveBeenCalled();
    const closed = setup(undefined,'0');
    for (const path of [scope+'/',scope+'/api/session',scope+'/api/oauth/start',callback()]) expect((await closed.request(path)).status).toBe(503);
    expect(closed.backend).not.toHaveBeenCalled();
  });

  it('issues and deletes only the selected external cookie on login and logout', async () => {
    let value = session + attrs;
    const {request,backend} = setup(() => {
      const headers = new Headers();
      headers.append('Set-Cookie',company+'=company'+attrs);
      headers.append('Set-Cookie',external+'='+value);
      headers.append('Set-Cookie',verifier+'='+proof+attrs);
      return Response.json({ok:true},{headers});
    });
    let result = await request(scope+'/api/login',write({Cookie:company+'=internal'}));
    expect(backend.mock.lastCall[1].headers.has('Cookie')).toBe(false);
    expect(result.headers.getSetCookie()).toEqual([external+'_'+slot+'='+session+attrs]);
    value = expires;
    result = await request(scope+'/api/logout',write());
    expect(result.headers.getSetCookie()).toEqual([external+'_'+slot+'='+expires]);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(external+'='+session);
  });

  it('starts provider authorization with a trusted slot and isolated browser verifier', async () => {
    const {request,backend} = setup(() => {
      const headers = new Headers();
      headers.append('Set-Cookie',verifier+'='+proof+attrs);
      headers.append('Set-Cookie',external+'='+session+attrs);
      return Response.json({url:'https://provider.invalid/authorize'},{headers});
    });
    const post = write({'X-Veyro-Mail-Slot':second});
    delete post.headers['X-CSRF-Token'];
    const res = await request(scope+'/api/oauth/start',post);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([verifier+'_'+slot+'='+proof+attrs]);
    expect(backend.mock.lastCall[0]).toBe(upstream+'/api/external/oauth/start');
    expect(backend.mock.lastCall[1].headers.get('X-Veyro-Mail-Slot')).toBe(slot);
    expect(backend.mock.lastCall[1].headers.get('Cookie')).toBe(external + '=' + session);
    for (const cookie of [verifier+'='+proof+'; Path=/; Secure', verifier+'='+proof+attrs+'; Domain=veyro.dk', verifier+'=wrong'+attrs]) {
      const invalid = setup(() => Response.json({ok:true},{headers:{'Set-Cookie':cookie}}));
      expect((await invalid.request(scope+'/api/oauth/start',post)).status).toBe(502);
    }
  });

  it.each(['google','microsoft'])('accepts a %s callback with only its verifier and returns safe cookies and a clean slot URL', async provider => {
    const {request,backend} = setup(() => providerReply(scope+'/',external+'='+session+attrs,verifier+'='+expires,company+'=not-allowed'+attrs));
    const result = await request(callback(provider,{state,code:'4/fixture+code',unexpected:'discarded'}),{headers:{Cookie:cookies,Authorization:'ignored','X-Veyro-Mail-Slot':second}});
    expect(result.status).toBe(303);
    expect(result.headers.get('Location')).toBe(scope+'/');
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(result.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(result.headers.getSetCookie()).toEqual([external+'_'+slot+'='+session+attrs,verifier+'_'+slot+'='+expires]);
    const [url,init] = backend.mock.lastCall;
    expect(url).toBe(upstream+'/api/external/oauth/callback/'+provider);
    expect(init.redirect).toBe('manual');
    expect(machineCookies(init.headers)).toEqual({[verifier]:proof,veyro_callback:{state,code:'4/fixture+code'}});
    expect(init.headers.has('Authorization')).toBe(false);
    expect(init.headers.get('X-Veyro-Mail-Slot')).toBe(slot);
    expect(await result.text()).toBe('');
  });

  it('declines invalid states/cookies and ambiguous parameters before contacting the origin', async () => {
    const {request,backend} = setup();
    for (const path of [callback('google',{state:slot+'.short',code:'x'}),callback('google',{state:state.toUpperCase(),code:'x'}),
      callback('google',{state,code:'x',error:'access_denied'}),callback('google',{state,code:'bad\ncode'}),
      callback()+'&state='+state, callback()+'&code=again',callback('google',{state,error:'unsafe error'}),callback('google',{state})]) {
      const result = await request(path,{headers:{Cookie:cookies}});
      expect(result.status).toBe(400);
      expect(result.headers.has('Set-Cookie')).toBe(false);
      expect(await result.text()).not.toContain(state);
    }
    expect((await request(callback(),{headers:{Cookie:[company+'=company',external+'_'+slot+'='+session,verifier+'_'+second+'='+proof].join('; ')}})).status).toBe(400);
    expect((await request(callback(),write())).status).toBe(405);
    expect((await request(callback('unknown'),{headers:{Cookie:cookies}})).status).toBe(404);
    const insecure = await request('http://mail.veyro.dk'+callback(),{headers:{Cookie:cookies}});
    expect(insecure.headers.has('Location')).toBe(false);
    expect(backend).not.toHaveBeenCalled();
  });

  it('permits a generic cancellation and rejects responses that could disclose callback secrets or switch slots', async () => {
    const cancel = setup(() => providerReply(scope+'/?error=oauth', verifier+'='+expires, external+'='+session+attrs));
    const path = callback('google',{state,error:'access_denied',error_description:'private'});
    const response = await cancel.request(path,{headers:{Cookie:cookies}});
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(scope+'/?error=oauth');
    expect(response.headers.getSetCookie()).toEqual([verifier+'_'+slot+'='+expires]);
    expect(cancel.backend.mock.lastCall[0]).not.toContain('private');
    expect(machineCookies(cancel.backend.mock.lastCall[1].headers).veyro_callback).toEqual({state,error:'access_denied'});
    for (const location of ['/','/e/'+second+'/',scope+'/?code=fixture','//example.invalid'+scope+'/',scope+'/#state']) {
      const unsafe = setup(() => providerReply(location, external+'='+session+attrs,verifier+'='+expires));
      const result = await unsafe.request(callback(),{headers:{Cookie:cookies}});
      expect(result.status).toBe(502);
      expect(result.headers.has('Location')).toBe(false);
      expect(result.headers.has('Set-Cookie')).toBe(false);
    }
    const failed = await setup(() => new Response('PRIVATE CALLBACK CONTENT',{status:400})).request(callback(),{headers:{Cookie:cookies}});
    expect(await failed.text()).not.toContain('PRIVATE CALLBACK CONTENT');
  });
});

describe('External OAuth registration bindings', () => {
  const google = {clientId:'fixture-google', clientSecret:'synthetic-google-secret'};
  const microsoft = {clientId:'fixture-microsoft', clientSecret:'synthetic-microsoft-secret'};
  const g = 'X-Veyro-Web-Google-OAuth', m = 'X-Veyro-Web-Microsoft-OAuth';
  const registrations = {veyro_reg_google:google, veyro_reg_microsoft:microsoft};
  const spoil = 'untrusted-google';
  const spoof = {Cookie:[cookies, 'veyro_reg_google='+spoil, 'veyro_reg_microsoft='+spoil, 'veyro_callback='+spoil].join('; '),
    [g]:spoil, [m]:spoil};
  const bindings = {VEYRO_GOOGLE_WEB_OAUTH:JSON.stringify(google), VEYRO_MICROSOFT_WEB_OAUTH:JSON.stringify(microsoft)};

  it('uses origin-only cookies for exactly the selected registration and never returns those cookies or headers', async () => {
    const {request,backend} = setup(url => {
      const headers = new Headers({[g]:'do-not-echo',[m]:'do-not-echo'});
      headers.append('Set-Cookie','veyro_reg_google=private; Secure; Path=/');
      headers.append('Set-Cookie','veyro_callback=private; Secure; Path=/');
      if (url.includes('/oauth/callback/')) {
        headers.append('Set-Cookie',external+'='+session+attrs);
        headers.set('Location',scope+'/');
        return new Response(null,{status:303,headers});
      }
      if (url.endsWith('/oauth/start')) headers.append('Set-Cookie',verifier+'='+proof+attrs);
      return Response.json({google:true,microsoft:true},{headers});
    },'1',bindings);
    for (const [path, options, expected] of [
      [scope+'/api/session', {headers:spoof}, {}],
      [scope+'/api/folders', {headers:spoof}, registrations],
      [scope+'/api/providers', {headers:spoof}, registrations],
      [scope+'/api/oauth/start', {...write(spoof),body:'{"provider":"google"}'}, {veyro_reg_google:google}],
      [scope+'/api/oauth/start', {...write(spoof),body:'{"provider":"microsoft"}'}, {veyro_reg_microsoft:microsoft}],
      [scope+'/api/send', write(spoof), registrations],
      [callback(), {headers:spoof}, {veyro_reg_google:google, veyro_callback:{state,code:'4/fixture+code'}}],
      [callback('microsoft'), {headers:spoof}, {veyro_reg_microsoft:microsoft, veyro_callback:{state,code:'4/fixture+code'}}],
      ['/api/session', {headers:spoof}, {}],
      ['/u/'+slot+'/api/session', {headers:spoof}, {}],
      ['/api/ai/connections', {headers:spoof}, {}],
      ['/mcp', {headers:spoof}, {}],
    ]) {
      const result = await request(path,options);
      expect([200,303]).toContain(result.status);
      const [url, init] = backend.mock.lastCall;
      expect(new URL(url).origin).toBe('https://post.veyro.dk');
      expect(new URL(url).search).toBe('');
      expect(init.redirect).toBe('manual');
      expect(init.headers.has(g)).toBe(false);
      expect(init.headers.has(m)).toBe(false);
      const sent = Object.entries(machineCookies(init.headers)).filter(([key]) => key.startsWith('veyro_'));
      expect(Object.fromEntries(sent)).toEqual(expected);
      expect(result.headers.has(g)).toBe(false);
      expect(result.headers.has(m)).toBe(false);
      expect(result.headers.getSetCookie().some(value => value.startsWith('veyro_'))).toBe(false);
      expect(await result.text()).not.toContain('synthetic-');
    }
    const redirected = setup(() => new Response(null,{status:302,headers:{Location:'https://outside.invalid/',[g]:'do-not-echo'}}),'1',bindings);
    const refused = await redirected.request(scope+'/api/folders',{headers:spoof});
    expect(refused.status).toBe(502);
    expect(refused.headers.has('Location')).toBe(false);
    expect(refused.headers.has(g)).toBe(false);
    expect(redirected.backend).toHaveBeenCalledOnce();
  });

  it('ignores malformed or absent secrets independently and excludes incoming substitutes', async () => {
    for (const config of [undefined, 'not json', 'null', '[]', '{}', JSON.stringify({clientId:'id',clientSecret:''}),
      JSON.stringify({clientId:'id',clientSecret:'new\nline'}), JSON.stringify({clientId:'id',clientSecret:'x'.repeat(2049)}),
      JSON.stringify({clientId:'id',clientSecret:'valid',other:'ignore'})]) {
      const {request,backend} = setup(undefined,'1',{...bindings,VEYRO_GOOGLE_WEB_OAUTH:config});
      expect((await request(scope+'/api/folders',{headers:spoof})).status).toBe(200);
      expect(machineCookies(backend.mock.lastCall[1].headers)).toEqual({[external]:session, veyro_reg_microsoft:microsoft});
    }
  });

  it('bounds OAuth payloads and blocks unauthenticated mail even with active registration bindings', async () => {
    const {request,backend} = setup(undefined,'1',bindings);
    expect((await request(scope+'/api/send',write({Cookie:'veyro_reg_google=spoof'}))).status).toBe(401);
    expect((await request(scope+'/api/oauth/start',{...write(spoof),body:'x'.repeat(4097)})).status).toBe(413);
    expect((await request(callback('google',{state,code:'x'.repeat(7500)}),{headers:spoof})).status).toBe(400);
    expect(backend).not.toHaveBeenCalled();
  });
});

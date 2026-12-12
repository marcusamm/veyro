export const TOOLS_CSS = String.raw`
@font-face{font-family:Inter;src:url('/static/inter-tight.woff2') format('woff2');font-display:swap;font-weight:100 900}
:root{--paper:#f4f2ec;--white:#fffefa;--ink:#242623;--muted:#696b63;--line:#d7d8cd;--orange:#f75b2b;--green:#384b3d;--soft:#e7e9df}*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:100px}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 Inter,Arial,sans-serif}a{color:inherit;text-decoration:none}button,input,select{font:inherit}button,a,input,select,summary{-webkit-tap-highlight-color:transparent}button,a,summary{touch-action:manipulation}button{cursor:pointer}button:disabled{cursor:default;opacity:.5}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid var(--orange);outline-offset:4px}button{color:inherit}h1,h2,h3,p{margin:0}h1,h2,h3{font-weight:500;line-height:1.08;letter-spacing:-.045em}p{color:var(--muted)}svg{width:24px;height:24px}small,.fine{font-size:13px;line-height:1.55;color:var(--muted)}.fine a{text-decoration:underline;text-underline-offset:3px}.eyebrow{font-size:12px;letter-spacing:.02em;line-height:1.4;color:var(--muted);display:block}i{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--orange);margin-right:10px}.skip-link{position:fixed;left:12px;top:-100px;background:var(--ink);color:white;padding:12px;z-index:30}.skip-link:focus{top:10px}.tools-header{max-width:1600px;margin:auto;display:flex;align-items:center;gap:42px;padding:28px 5vw;border-bottom:1px solid var(--line)}.tools-brand{display:flex;align-items:center;gap:12px;font-size:23px;font-weight:600;letter-spacing:-.04em}.brand-mark{background:var(--ink);color:var(--paper);border-radius:10px;font-size:30px;line-height:43px;text-align:center;width:45px;height:45px}.brand-mark span{color:var(--orange)}.tools-brand>span:last-child{display:flex;align-items:baseline;gap:7px}.tools-brand small{font-size:19px;font-weight:400;letter-spacing:-.03em}.tools-header>nav{display:flex;gap:24px;font-size:14px;margin-left:32px}.header-actions{display:flex;align-items:center;gap:22px;margin-left:auto}.language-switch{display:flex;gap:3px;padding:4px;border:1px solid var(--line);border-radius:24px}.language-switch a{font-size:11px;padding:5px 8px;border-radius:20px}.language-switch a[aria-current]{color:var(--paper);background:var(--ink)}.button{display:inline-flex;align-items:center;justify-content:space-between;gap:26px;padding:15px 23px;border:1px solid var(--ink);border-radius:100px;font-weight:500;line-height:1.2;background:transparent;min-height:48px}.button.primary{background:var(--ink);color:var(--white)}.button.primary:hover{background:var(--green)}.button.small{font-size:14px;padding:12px 18px;min-height:42px}.text-link{display:inline-flex;align-items:center;gap:18px;background:none;border:0;border-bottom:1px solid var(--line);padding:7px 0;font-size:14px}.text-link:hover{border-color:var(--orange)}.quiet-button{border:0;background:none;padding:8px;font-size:13px}.quiet-button:hover{color:var(--orange)}.tools-main{max-width:1440px;margin:0 auto;padding:0 5vw}.tools-hero{display:grid;grid-template-columns:1.1fr 1fr;gap:6%;padding:95px 0 110px;align-items:center}.hero-copy h1{font-size:clamp(48px,5.2vw,78px);margin:30px 0;max-width:680px;line-height:1.02;letter-spacing:-.055em}.hero-copy h1 em{font-style:normal;color:var(--muted)}.hero-copy>p{font-size:18px;line-height:1.55;max-width:470px}.hero-actions{display:flex;align-items:center;gap:24px;margin:35px 0 18px}.hero-sheet{transform:rotate(2deg);background:var(--white);border:1px solid #dcddd1;border-radius:20px;box-shadow:0 20px 50px #2426230b,0 4px 0 #e9e8dd;overflow:hidden}.sheet-top{padding:15px 22px;background:#eceee4;display:flex;justify-content:space-between;align-items:center;font-size:12px}.sheet-top>span:last-child{font-size:20px;letter-spacing:-.08em;font-weight:700}.sheet-heading{padding:27px 27px 24px}.sheet-heading h2{font-size:29px;max-width:320px;margin-top:12px}.sheet-grid{display:grid;grid-template-columns:repeat(3,1fr);margin:0 26px;border-top:1px solid var(--line);padding-top:18px;gap:10px}.sheet-grid span{font-size:11px;color:var(--muted);display:block}.sheet-grid strong{font-size:28px;font-weight:500;display:block;margin-top:7px}.sheet-graph{height:105px;display:flex;align-items:flex-end;gap:14px;padding:5px 30px 0;position:relative;margin-top:18px;background:repeating-linear-gradient(0deg,transparent 0,transparent 29px,#e4e5dc 30px,transparent 31px)}.sheet-graph span{width:13%;height:84%;background:#c8cdbd;border-radius:3px 3px 0 0}.sheet-graph span:nth-child(2){height:71%}.sheet-graph span:nth-child(3){height:59%}.sheet-graph span:nth-child(4){height:42%}.sheet-graph span:nth-child(5){height:30%;background:var(--orange)}.sheet-graph span:nth-child(6){height:76%;background:var(--green)}.sheet-graph span:nth-child(7){height:65%;background:var(--green)}.sheet-graph b{position:absolute;border-top:1px dashed var(--orange);left:20px;right:20px;bottom:40%}.sheet-answer{display:grid;grid-template-columns:1fr auto;gap:5px;background:var(--green);color:white;padding:22px 27px}.sheet-answer>span:first-child{font-size:13px;color:#d5dfd1}.sheet-answer strong{font-size:44px;grid-row:2;letter-spacing:-.045em;font-weight:500}.sheet-answer strong small{margin-left:8px;color:#d5dfd1;font-size:15px;letter-spacing:0}.round-arrow{grid-column:2;grid-row:1/3;align-self:center;border:1px solid #768571;border-radius:50%;width:46px;height:46px;display:grid;place-items:center;font-size:24px}.sheet-foot{padding:14px 27px;display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}.sheet-foot span{font-family:Georgia,serif;font-size:16px}
.section-heading{display:flex;align-items:end;justify-content:space-between;gap:24px;padding:0 0 30px}.section-heading h1,.section-heading h2{font-size:clamp(30px,3vw,44px);margin-top:12px}.section-heading>p{font-size:13px;text-align:right}.library{padding-bottom:60px}.template-list{border-top:1px solid var(--ink)}.template-item{display:grid;grid-template-columns:62px 1.2fr 1fr auto;gap:24px;align-items:center;padding:29px 0;border-bottom:1px solid var(--line)}.template-icon{width:58px;height:58px;display:grid;place-items:center;border-radius:17px;background:#e5e8dc;color:var(--green);flex-shrink:0}.template-icon svg{width:28px;height:28px}.template-title h3{font-size:23px;line-height:1.15;margin-top:7px}.template-item>p{font-size:14px;max-width:310px}.template-item:nth-child(2) .template-icon{background:#f4dfce;color:#814d2b}.template-item:nth-child(3) .template-icon{background:#e1e2e0;color:#52595e}.template-item:nth-child(4) .template-icon{background:#e7e3d6;color:#7b6b42}.template-action{background:none;border:0;border-bottom:1px solid var(--line);padding:10px 0;display:flex;align-items:center;gap:24px;font-size:13px;white-space:nowrap}.template-action span{font-size:21px}.template-action:hover{border-color:var(--orange)}.how-it-works{display:grid;grid-template-columns:repeat(3,1fr);gap:60px;padding:20px 0 70px}.how-it-works>div>span{display:block;font-size:12px;color:var(--orange);margin-bottom:20px}.how-it-works h3{font-size:23px;margin-bottom:12px}.how-it-works p{font-size:14px}.join-panel{display:grid;grid-template-columns:1fr 1fr;gap:10%;background:#e6e8dd;padding:56px;border-radius:28px;margin:15px 0 70px}.join-panel h2{font-size:42px;margin:18px 0;max-width:400px}.join-panel p{font-size:15px;max-width:400px}.join-detail{font-size:13px;margin-top:18px}.join-detail span{color:var(--green);margin-right:12px}.join-form{display:grid;gap:18px;align-content:start}.join-form .button{width:100%}.join-form .fine{font-size:12px}label{display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--muted)}input,select{width:100%;min-height:45px;border:1px solid #c9cdbf;background:var(--white);padding:10px 13px;border-radius:8px;color:var(--ink);font-size:15px;min-width:0}input:hover,select:hover{border-color:#8d9786}input:focus,select:focus{border-color:var(--green)}.tools-footer{max-width:1440px;margin:auto;padding:32px 5vw 38px;border-top:1px solid var(--line);display:flex;align-items:center;gap:35px}.footer-brand{font-size:27px;font-weight:600;letter-spacing:-.06em}.footer-brand span{color:var(--orange)}.tools-footer p{font-size:12px}.tools-footer nav{margin-left:auto;display:flex;gap:26px;font-size:12px}.plans{padding:58px 0 60px}.count{display:inline-grid;place-items:center;margin-left:16px;vertical-align:middle;font-size:15px;letter-spacing:0;border:1px solid var(--line);border-radius:50%;width:30px;height:30px}.project-list{border-top:1px solid var(--line)}.project-item{display:flex;align-items:center;gap:22px;border-bottom:1px solid var(--line);padding:22px 0}.project-icon{display:grid;place-items:center;width:44px;height:44px;background:var(--soft);border-radius:12px}.project-name{flex:1;min-width:0}.project-name strong{display:block;font-size:19px;font-weight:500;overflow-wrap:anywhere}.project-name span{display:block;color:var(--muted);font-size:12px;margin-top:5px}.empty-plans{display:flex;gap:26px;padding:32px;background:#e9ebe1;border-radius:16px;align-items:center}.empty-plans>span{display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;width:60px;height:60px;flex-shrink:0}.empty-plans h2{font-size:26px}.empty-plans p{font-size:14px;margin-top:8px}.archived{padding:22px 0;font-size:13px}.archived>summary{cursor:pointer;display:flex;gap:12px;width:fit-content;align-items:center;min-height:30px}.archived>summary:before{content:'+'}.archived[open]>summary:before{content:'−'}.archived>p{padding-top:20px}.workspace-note{display:flex;gap:22px;margin:0 0 55px;padding:24px;border-top:1px solid var(--line);font-size:14px}.workspace-top{display:flex;justify-content:space-between;align-items:center;margin:28px 0 35px}.workspace-top>span{font-size:12px;color:var(--muted)}.workspace-title{display:flex;gap:23px;align-items:center;margin-bottom:35px}.workspace-title h1{font-size:clamp(30px,3vw,44px);margin:9px 0;overflow-wrap:anywhere}.workspace-title p{font-size:15px}.editor-toolbar{display:flex;align-items:end;gap:18px;padding:24px;background:#e9ebe1;border-radius:16px}.editor-toolbar>label:first-child{flex:1}.currency-select{max-width:115px}.save-area{display:flex;align-items:center;gap:18px}.save-area>span{font-size:12px;color:var(--muted);max-width:125px}.currency-hint{margin:10px 0 30px}.editor-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:32px;align-items:start}.editor-fields,.results-panel{min-width:0}.panel-heading{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding:0 0 15px;margin-bottom:18px}.panel-heading h2{font-size:25px}.panel-heading>span{font-size:12px;color:var(--muted)}.editor-fields>.fine{margin-bottom:20px}.live-dot{width:7px;height:7px;border-radius:50%;background:var(--green)}fieldset{margin:0;padding:0;border:0;min-width:0}.input-row{border:1px solid var(--line);border-radius:12px;background:var(--white);margin-bottom:10px}.input-row>summary{list-style:none;display:flex;align-items:center;gap:12px;padding:17px 18px;cursor:pointer}.input-row>summary::-webkit-details-marker{display:none}.row-index{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}.row-toggle{margin-left:auto;font-size:20px;font-weight:300}.input-row[open] .row-toggle{transform:rotate(45deg)}.input-row-body{padding:5px 18px 18px}.fields-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 12px}.fields-grid input{background:#f7f7f1;font-size:14px;padding:9px;min-height:42px}.fields-grid label{font-size:11px;justify-content:space-between;line-height:1.35}.remove-row{display:flex;gap:20px;margin:20px 0 0 auto;align-items:center;border:0;background:none;color:var(--muted);font-size:12px}.add-row{width:100%;padding:14px;border:1px dashed #aeb5a5;border-radius:10px;background:transparent;text-align:center;font-size:14px;margin-top:2px}.add-row:hover{background:var(--soft)}.editor-fields>p:last-child{margin-top:13px}.settings-fields{background:var(--soft);padding:20px;border-radius:12px;margin-bottom:15px}.settings-fields h3{font-size:18px;margin-bottom:15px}.results-panel{border-radius:16px;background:#e7eadf;padding:25px}.result-overview>.eyebrow{margin:3px 0 12px}.metric-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:22px}.metric{border-bottom:1px solid #cbd2bf;padding:0 0 14px;min-width:0}.metric span{font-size:11px;color:var(--muted);display:block}.metric strong{font-weight:500;display:block;font-size:30px;letter-spacing:-.04em;overflow-wrap:anywhere}.metric strong small{font-size:11px;letter-spacing:0}.result-row{background:#f8f9f2;border-radius:10px;margin-top:10px;padding:15px}.result-row>summary{list-style:none;display:flex;justify-content:space-between;gap:16px;cursor:pointer}.result-row>summary::-webkit-details-marker{display:none}.result-row>summary b{display:block;font-size:15px;font-weight:500;margin:4px 0;overflow-wrap:anywhere}.result-row>summary small{font-size:10px;line-height:1.3;display:block}.status{font-size:10px;font-style:normal;color:var(--green)}.status.attention{color:#9b3b18}.row-result{text-align:right;min-width:90px}.row-result strong{font-size:24px;letter-spacing:-.04em;font-weight:500;white-space:nowrap}.row-result strong small{display:inline;font-size:10px;margin-left:3px}.result-row dl{margin:15px 0 0;border-top:1px solid var(--line);padding-top:9px}.result-row dl>div{display:flex;justify-content:space-between;gap:20px;font-size:11px;margin:6px 0}.result-row dt{color:var(--muted)}.result-row dd{margin:0;text-align:right}.result-row dd small{font-size:10px}.result-empty{padding:24px 0}.result-empty-icon svg{width:40px;height:40px}.result-empty p{margin:20px 0 10px}.preview-stale{opacity:.45}[data-preview-status]{font-size:12px;color:#9b3b18;margin-bottom:10px}[data-preview-status]:empty{margin:0}.editor-bottom{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:20px 0 40px;font-size:12px;color:var(--muted)}.editor-bottom .text-link{font-size:12px}.calculation-guide{display:grid;grid-template-columns:1fr 2fr;gap:45px;padding:36px 0 55px;border-top:1px solid var(--line)}.calculation-guide h2{font-size:30px;margin-top:15px}.calculation-guide p{font-size:14px;line-height:1.7}.calculation-guide details{margin-top:20px;border-top:1px solid var(--line);padding-top:16px;font-size:14px}.calculation-guide summary{cursor:pointer}.calculation-guide details p{margin-top:12px}.notice,.error{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:16px 22px;border-radius:12px;font-size:14px;margin:24px 0}.notice{background:#e5eadc;color:#304932}.error{background:#f7dfd4;color:#8b341d}.auth-panel{max-width:620px;margin:80px auto 120px;padding:50px;background:var(--white);border:1px solid var(--line);border-radius:22px}.auth-icon{display:block;color:var(--orange);font-size:50px;margin-bottom:20px}.auth-panel h1{font-size:44px;margin:18px 0}.auth-panel>p{font-size:16px;margin-bottom:30px}.auth-panel .text-link{margin-top:26px}.auth-panel .button{width:100%}
@media(min-width:1450px){.tools-main,.tools-footer{padding-left:60px;padding-right:60px}}@media(max-width:1050px){.tools-header{gap:20px}.tools-header>nav{margin-left:10px;gap:18px}.header-actions{gap:12px}.hero-copy h1{font-size:58px}.tools-hero{gap:5%;padding:70px 0 80px}.hero-actions{align-items:start;flex-direction:column;gap:15px}.sheet-heading h2{font-size:25px}.template-item{grid-template-columns:52px 1fr 1fr;gap:18px}.template-item form,.template-item>.template-action{grid-column:2/4;justify-self:start}.template-icon{width:50px;height:50px}.template-title h3{font-size:22px}.template-item>p{max-width:100%}.join-panel{padding:38px;gap:40px}.editor-grid{gap:22px;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}.fields-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.results-panel{padding:20px}.save-area{flex-direction:column;align-items:end;gap:6px}.save-area>span{max-width:none}.how-it-works{gap:30px}}
@media(max-width:720px){html{scroll-padding-top:20px}.tools-header{padding:18px 5vw;gap:12px;flex-wrap:wrap}.tools-brand{font-size:20px;gap:8px}.brand-mark{width:36px;height:36px;line-height:35px;font-size:26px;border-radius:9px}.tools-brand small{font-size:16px}.tools-header>nav{order:3;width:100%;margin:4px 0 0;font-size:12px;gap:22px}.header-actions{gap:8px}.header-actions>.button{font-size:12px;padding:9px 12px;min-height:36px}.language-switch{gap:0;padding:2px}.language-switch a{padding:4px 5px;font-size:10px}.header-actions .quiet-button{padding:5px;font-size:11px}.tools-hero{grid-template-columns:1fr;padding:44px 0 65px;gap:46px}.hero-copy h1{font-size:clamp(44px,11vw,68px);margin:22px 0;line-height:1.03}.hero-copy>p{font-size:16px}.hero-copy>.eyebrow{font-size:11px}.hero-actions{flex-direction:row;align-items:center;gap:18px;margin:26px 0 15px;flex-wrap:wrap}.hero-actions .button{font-size:14px;padding:14px 20px}.hero-actions .text-link{font-size:13px;gap:10px}.hero-sheet{margin:0 8px;transform:rotate(1deg)}.sheet-heading{padding:22px}.sheet-heading h2{font-size:27px;max-width:270px}.sheet-answer strong{font-size:38px}.section-heading{display:block;padding-bottom:24px}.section-heading>p{text-align:left;margin-top:14px}.section-heading h1,.section-heading h2{font-size:32px}.template-item{grid-template-columns:42px 1fr;gap:12px 18px;padding:24px 0}.template-icon{width:42px;height:42px;border-radius:12px}.template-icon svg{width:25px;height:25px}.template-item>p{grid-column:2;font-size:13px}.template-item form,.template-item>.template-action{grid-column:2}.template-action{font-size:12px;gap:26px;min-height:40px}.template-title h3{font-size:22px}.library{padding-bottom:36px}.how-it-works{grid-template-columns:1fr;gap:24px;padding:0 0 40px}.how-it-works>div{position:relative;padding-left:40px}.how-it-works>div>span{position:absolute;left:0;top:4px}.how-it-works h3{font-size:22px;margin-bottom:8px}.join-panel{grid-template-columns:1fr;padding:28px 23px;border-radius:20px;gap:30px;margin:0 0 40px}.join-panel h2{font-size:36px}.join-panel p{font-size:14px}.tools-footer{flex-wrap:wrap;gap:12px 24px;padding-top:25px}.tools-footer p{font-size:11px;overflow-wrap:anywhere}.tools-footer nav{width:100%;margin:8px 0 0;font-size:11px}.plans{padding:35px 0}.plans .section-heading .button{margin-top:20px;font-size:13px}.empty-plans{padding:22px;gap:16px;align-items:start}.empty-plans>span{width:40px;height:40px}.empty-plans h2{font-size:25px}.empty-plans p{font-size:13px}.project-item{gap:13px;flex-wrap:wrap}.project-name{flex-basis:75%}.project-name strong{font-size:18px}.project-item>.text-link{margin-left:57px}.project-name span{font-size:11px}.project-item form{margin-left:auto}.workspace-top{margin:22px 0;gap:20px}.workspace-top>.text-link{font-size:12px}.workspace-top>span{font-size:10px;text-align:right}.workspace-title{gap:14px;align-items:start;margin-bottom:25px}.workspace-title h1{font-size:31px;line-height:1.1}.workspace-title p{font-size:13px}.workspace-title .template-icon{margin-top:24px}.editor-toolbar{padding:17px;flex-wrap:wrap;gap:15px;border-radius:12px}.editor-toolbar>label:first-child{min-width:160px}.currency-select{width:86px}.save-area{width:100%;flex-direction:row;justify-content:space-between;align-items:center}.save-area .button{font-size:13px;padding:13px 20px;min-height:42px}.currency-hint{font-size:11px;margin-bottom:25px}.editor-grid{grid-template-columns:1fr;gap:28px}.fields-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.panel-heading h2{font-size:24px}.editor-fields>.fine{font-size:12px}.editor-bottom{flex-wrap:wrap;gap:10px 20px;padding:20px 0 30px}.editor-bottom>span{width:100%}.calculation-guide{grid-template-columns:1fr;gap:20px;padding:26px 0 40px}.calculation-guide h2{font-size:29px;margin-top:10px}.calculation-guide p{font-size:13px}.auth-panel{padding:30px 24px;margin:45px auto 70px}.auth-panel h1{font-size:35px}.notice,.error{font-size:13px;padding:16px;align-items:start;flex-direction:column}.workspace-note{font-size:13px;padding:18px 0}.metric strong{font-size:31px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}@media print{.tools-header,.tools-footer,.editor-toolbar .save-area,.add-row,.remove-row,.editor-bottom,.workspace-top{display:none}.tools-main{max-width:none;padding:0}.editor-grid{display:block}.results-panel{margin-top:30px}.input-row,.result-row{break-inside:avoid}}

@media screen {
  html.portal-theme {
    --paper:var(--bg); --white:var(--surface); --soft:var(--hover);
    --orange:var(--accent); --green:var(--ok);
  }
  .portal-theme .brand-mark { background:var(--surface); color:var(--ink); border:1px solid var(--line-strong) }
  .tools-subnav {
    max-width:1440px; padding-block:12px; flex-wrap:wrap; gap:8px 18px; justify-content:space-between;
  }
  @media (min-width:1450px) { .tools-subnav { padding-inline:60px } }
  .tools-subnav > nav { margin:0; width:auto; order:0; flex-wrap:wrap; gap:4px 18px }
  .tools-subnav > nav a { padding-block:8px }
  .tools-subnav > nav a:hover { color:var(--accent) }
  .tools-subnav .header-actions { margin-left:0 }
  .portal-theme .skip-link { color:var(--bg) }
  .portal-theme .button.primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent) }
  .portal-theme .button.primary:hover { background:var(--active); border-color:var(--active) }
  .portal-theme .hero-sheet { border-color:var(--line); box-shadow:0 12px 30px #0003 }
  .portal-theme .sheet-top, .portal-theme .sheet-answer { background:var(--hover); color:var(--ink) }
  .portal-theme .sheet-answer > span:first-child, .portal-theme .sheet-answer strong small { color:var(--muted) }
  .portal-theme .round-arrow, .portal-theme .metric, .portal-theme .add-row { border-color:var(--line-strong) }
  .portal-theme .sheet-graph { background:repeating-linear-gradient(0deg,transparent 0 29px,var(--line) 30px,transparent 31px) }
  .portal-theme .sheet-graph span:nth-child(-n+4) { background:var(--line-strong) }
  .portal-theme .template-icon, .portal-theme .template-item:nth-child(n) .template-icon {
    background:var(--hover); color:var(--accent); border:1px solid var(--line);
  }
  .portal-theme :is(.join-panel,.empty-plans,.editor-toolbar,.results-panel,.result-row) {
    background:var(--surface); border:1px solid var(--line);
  }
  .portal-theme :is(input, select), .portal-theme .fields-grid input { background:var(--control); border-color:var(--line-strong) }
  .portal-theme :is(input, select):hover { border-color:var(--muted) }
  .portal-theme :is(input, select):focus { border-color:var(--accent) }
  .portal-theme .notice { background:var(--ok-bg); color:var(--ok) }
  .portal-theme .error { background:var(--err-bg); color:var(--err) }
  .portal-theme .status.attention, .portal-theme [data-preview-status] { color:var(--warn) }
  .portal-theme .preview-stale { opacity:.75 }
}
@media print {
  html.portal-theme { color-scheme:light; --paper:#fff; --white:#fff; --ink:#171714; --muted:#45453e }
  .portal-theme .sheet-answer, .portal-theme .sheet-answer > span:first-child, .portal-theme .sheet-answer strong small {
    color:var(--ink); background:var(--white);
  }
}

`;

export const TOOLS_JS = String.raw`
(() => {
  const form = document.querySelector('[data-editor]');
  if (!form || form.dataset.disabled === '1') return;
  const rows = form.querySelector('[data-input-rows]');
  const template = form.querySelector('[data-row-template]');
  const results = form.querySelector('[data-results]');
  const previewStatus = form.querySelector('[data-preview-status]');
  const saveState = form.querySelector('[data-save-state]');
  let dirty = form.dataset.dirty === '1', timer, controller, generation = 0;
  function values(root, attribute) {
    return Object.fromEntries(Array.from(root.querySelectorAll('['+attribute+']')).map(input => [input.getAttribute(attribute), input.type === 'number' ? (input.value.trim() === '' ? null : Number(input.value)) : input.value]));
  }
  function collect() {
    const data = { settings: values(form, 'data-setting-field'), rows: Array.from(rows.children).map(row => values(row, 'data-row-field')) };
    form.elements.data.value = JSON.stringify(data);
    return data;
  }
  function relabel() {
    Array.from(rows.children).forEach((row, i) => {
      row.querySelector('.row-index').textContent = String(i+1).padStart(2,'0');
      const title = row.querySelector('[data-row-field="item"], [data-row-field="supplier"]');
      row.querySelector('[data-row-title]').textContent = title?.value || form.dataset.rowLabel+' '+(i+1);
      row.querySelectorAll('[data-row-field]').forEach(input => { input.id = 'row-'+i+'-'+input.dataset.rowField; input.closest('label').htmlFor = input.id; });
      row.querySelector('[data-remove-row]').disabled = rows.children.length <= 1;
    });
    form.querySelector('[data-add-row]').disabled = rows.children.length >= Number(form.dataset.maxRows);
  }
  async function preview() {
    clearTimeout(timer);
    const current = ++generation;
    controller?.abort();
    controller = new AbortController();
    collect();
    if (!form.checkValidity()) {
      previewStatus.textContent = form.dataset.invalid;
      results.classList.add('preview-stale');
      return;
    }
    const body = new URLSearchParams(new FormData(form));
    try {
      const response = await fetch('/tools/preview', {method:'POST',body,signal:controller.signal});
      if (current !== generation) return;
      if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('session');
      const result = await response.json();
      if (current !== generation) return;
      if (!response.ok) { previewStatus.textContent = result.error || form.dataset.invalid; results.classList.add('preview-stale'); return; }
      results.innerHTML = result.html;
      results.classList.remove('preview-stale');
      previewStatus.textContent = '';
    } catch (error) {
      if (error.name !== 'AbortError' && current === generation) { previewStatus.textContent = form.dataset.connection; results.classList.add('preview-stale'); }
    }
  }
  function changed() {
    ++generation;
    controller?.abort();
    dirty = true;
    saveState.textContent = form.dataset.unsaved;
    results.classList.add('preview-stale');
    relabel();
    collect();
    clearTimeout(timer);
    timer = setTimeout(preview, 450);
  }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-row]');
    if (remove && rows.children.length > 1) { remove.closest('[data-input-row]').remove(); changed(); }
    if (event.target.closest('[data-add-row]') && rows.children.length < Number(form.dataset.maxRows)) {
      const clone = template.content.cloneNode(true);
      const row = clone.querySelector('[data-input-row]');
      row.open = true;
      const sku = clone.querySelector('[data-row-field="sku"]');
      if(sku) {
        const used = new Set(Array.from(rows.querySelectorAll('[data-row-field="sku"]')).map(el => el.value.trim().toLowerCase()));
        let n=rows.children.length+1;
        while(used.has('sku-'+String(n).padStart(3,'0')))n++;
        sku.value='SKU-'+String(n).padStart(3,'0');
      }
      const supplier = clone.querySelector('[data-row-field="supplier"]');
      if(supplier) {
        const used = new Set(Array.from(rows.querySelectorAll('[data-row-field="supplier"]')).map(el => el.value.trim().toLowerCase()));
        let n=rows.children.length+1;
        while(used.has((form.dataset.newSupplier+' '+n).toLowerCase()))n++;
        supplier.value=form.dataset.newSupplier+' '+n;
      }
      const item = clone.querySelector('[data-row-field="item"]');
      if(item) item.value=form.dataset.newItem+' '+(rows.children.length+1);
      rows.appendChild(clone); changed();
      rows.lastElementChild.querySelector('input')?.focus();
    }
  });
  form.addEventListener('submit', () => { collect(); dirty = false; clearTimeout(timer); controller?.abort(); });
  window.addEventListener('beforeunload', event => { if(dirty){event.preventDefault(); event.returnValue='';} });
  relabel();
})();
`;

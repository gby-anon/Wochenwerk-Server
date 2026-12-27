<script lang="ts">
  import { onMount } from "svelte";
  let { onclose }: { onclose: () => void } = $props();
  type Status = { uptimeSeconds:number; version:string; databaseBytes:number; databaseWritable:boolean; counts:Record<string,number>; memoryBytes:number; port:number; detectedUrl:string; publicUrl:string; clients:{id:string;label:string;last_seen:number}[] };
  let configured = $state<boolean | null>(null);
  let authenticated = $state(false);
  let pin = $state("");
  let pinAgain = $state("");
  let error = $state("");
  let busy = $state(false);
  let status = $state<Status | null>(null);
  let publicUrl = $state("");
  const formatBytes = (value:number) => value < 1024*1024 ? `${(value/1024).toFixed(0)} KB` : `${(value/1024/1024).toFixed(1)} MB`;
  const duration = (seconds:number) => {
    const days=Math.floor(seconds/86400), hours=Math.floor(seconds%86400/3600), minutes=Math.floor(seconds%3600/60);
    return [days ? `${days} Tage` : "",hours ? `${hours} Std.` : "",`${minutes} Min.`].filter(Boolean).join(", ");
  };
  async function request(path:string, options:RequestInit={}) {
    const response=await fetch(path,{...options,headers:{'content-type':'application/json',...options.headers}});
    const data=await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  async function refresh() {
    status=await request('/api/admin/status');
    publicUrl=status.publicUrl;
    authenticated=true;
  }
  async function initialize() {
    try {
      configured=(await request('/api/admin/state')).configured;
      if(configured) { try { await refresh(); } catch { /* session expired: show PIN form */ } }
    } catch(e) { error=e instanceof Error?e.message:"Server nicht erreichbar"; configured=false; }
  }
  async function submitPin() {
    error="";
    if (!/^\d{6,12}$/.test(pin)) { error="Bitte eine PIN mit 6 bis 12 Ziffern eingeben."; return; }
    if (!configured && pin!==pinAgain) { error="Die PIN-Eingaben stimmen nicht überein."; return; }
    busy=true;
    try {
      await request(configured?'/api/admin/login':'/api/admin/setup',{method:'POST',body:JSON.stringify({pin})});
      configured=true; pin=""; pinAgain=""; await refresh();
    } catch(e) { error=e instanceof Error?e.message:"Anmeldung fehlgeschlagen"; }
    finally { busy=false; }
  }
  async function saveUrl() {
    try { await request('/api/admin/settings',{method:'PUT',body:JSON.stringify({publicUrl})}); await refresh(); error="Zugriffsadresse gespeichert."; }
    catch(e) { error=e instanceof Error?e.message:"Speichern fehlgeschlagen"; }
  }
  async function logout() { await request('/api/admin/logout',{method:'POST'}); authenticated=false; status=null; }
  onMount(() => { void initialize(); });
</script>

<section class="admin">
  <header class="admin__header">
    <div><p class="admin__eyebrow">WOCHENWERK</p><h1>Administration</h1></div>
    <button class="btn quiet sm" onclick={onclose}>Zurück zum Kalender</button>
  </header>
  {#if configured === null}
    <p>Verbindungsstatus wird geladen …</p>
  {:else if !authenticated}
    <div class="admin__card admin__auth">
      <h2>{configured ? "Admin-Anmeldung" : "Admin-PIN einrichten"}</h2>
      <p>{configured ? "Bitte gib deine Admin-PIN ein." : "Lege eine PIN mit 6 bis 12 Ziffern fest. Sie wird ausschließlich gehasht auf dem Server gespeichert."}</p>
      <label>Admin-PIN<input type="password" inputmode="numeric" autocomplete={configured?"current-password":"new-password"} bind:value={pin} /></label>
      {#if !configured}<label>PIN wiederholen<input type="password" inputmode="numeric" autocomplete="new-password" bind:value={pinAgain}/></label>{/if}
      {#if error}<p class="admin__error" role="alert">{error}</p>{/if}
      <button class="btn primary" disabled={busy} onclick={submitPin}>{configured?"Anmelden":"PIN einrichten"}</button>
    </div>
  {:else if status}
    <div class="admin__toolbar"><span class="admin__ok">● Server erreichbar</span><button class="btn quiet sm" onclick={logout}>Abmelden</button></div>
    <div class="admin__grid">
      <article class="admin__card"><h2>Systemstatus</h2><dl>
        <dt>Laufzeit</dt><dd>{duration(status.uptimeSeconds)}</dd>
        <dt>Version</dt><dd>{status.version}</dd>
        <dt>Datenbank</dt><dd>{status.databaseWritable?"OK":"Prüfung fehlgeschlagen"}</dd>
        <dt>Datenbankgröße</dt><dd>{formatBytes(status.databaseBytes)}</dd>
        <dt>RAM-Verbrauch</dt><dd>{formatBytes(status.memoryBytes)}</dd>
        <dt>Port</dt><dd>{status.port}</dd>
      </dl></article>
      <article class="admin__card"><h2>Datensätze</h2><dl>
        <dt>Termine</dt><dd>{status.counts.appointments??0}</dd><dt>Serien</dt><dd>{status.counts.series??0}</dd><dt>Karten</dt><dd>{status.counts.cards??0}</dd><dt>Personen</dt><dd>{status.counts.people??0}</dd>
      </dl></article>
      <article class="admin__card"><h2>Netzwerkzugriff</h2>
        <p>Aus dem aktuellen Zugriff erkannte Adresse</p>
        {#if status.detectedUrl}<p><code>{status.detectedUrl}</code></p>{:else}<p>Keine Adresse erkannt.</p>{/if}
        <label>Öffentliche Zugriffs-URL<input type="url" placeholder="https://wochenwerk.lan" bind:value={publicUrl}/></label>
        <button class="btn primary sm" onclick={saveUrl}>Adresse speichern</button>
        <p class="admin__hint">Bei Verwendung eines Reverse Proxys hier dessen interne URL eintragen.</p>
      </article>
      <article class="admin__card"><h2>Verbundene Geräte</h2>
        {#if status.clients.length}<ul>{#each status.clients as client}<li>{client.label}<small>Zuletzt aktiv: {new Date(client.last_seen).toLocaleTimeString("de-DE")}</small></li>{/each}</ul>{:else}<p>Noch keine aktiven Geräte erfasst.</p>{/if}
        <p class="admin__hint">Aktiv bedeutet: in den letzten fünf Minuten gemeldet.</p>
      </article>
    </div>
    {#if error}<p role="status">{error}</p>{/if}
    <div class="admin__footer"><span>Weitere Verwaltungsbereiche folgen: Datensicherung, Datenpflege und Protokolle.</span><button class="btn quiet sm" onclick={refresh}>Aktualisieren</button></div>
  {/if}
</section>

<style>
  .admin{height:100%;overflow:auto;padding:clamp(16px,3vw,36px);max-width:1200px;margin:auto;color:var(--text)}
  .admin__header,.admin__toolbar,.admin__footer{display:flex;align-items:center;justify-content:space-between;gap:16px}
  .admin__header h1{margin:0;font-size:clamp(24px,4vw,34px)} .admin__eyebrow{font-size:11px;letter-spacing:.12em;color:var(--text-dim);margin:0 0 5px}
  .admin__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:14px;margin-top:18px}
  .admin__card{background:var(--panel,var(--surface));border:1px solid var(--line);border-radius:14px;padding:18px;min-width:0}
  .admin__card h2{font-size:17px;margin:0 0 14px}.admin__card p{font-size:13px;color:var(--text-dim)}
  .admin__card dl{display:grid;grid-template-columns:1fr auto;gap:10px;margin:0;font-size:13px}.admin__card dt{color:var(--text-dim)}.admin__card dd{margin:0;text-align:right;font-weight:600}
  .admin__card label{display:grid;gap:6px;margin:12px 0;font-size:13px}
  .admin__card input,.admin__auth input{width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}
  .admin__auth{max-width:420px;margin:8vh auto}.admin__auth p{font-size:14px;color:var(--text-dim);line-height:1.5}.admin__auth label{display:grid;gap:6px;margin:14px 0;font-size:13px}
  .admin__error{color:var(--danger)!important}.admin__ok{color:var(--success);font-size:13px}.admin__hint{font-size:12px!important}
  .admin__card code{font-size:12px;overflow-wrap:anywhere}.admin__card ul{list-style:none;padding:0;margin:0}.admin__card li{padding:9px 0;border-bottom:1px solid var(--line);font-size:13px}.admin__card li small{display:block;color:var(--text-dim);margin-top:3px}
  .admin__footer{margin-top:20px;font-size:12px;color:var(--text-dim)}
  @media(max-width:600px){.admin__header{align-items:flex-start}.admin__footer{align-items:flex-start;flex-direction:column}}
</style>
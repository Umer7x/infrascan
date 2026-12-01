
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { assetAPI, authAPI, adminAPI, getToken, clearToken, imageAPI } from "./api";
import "./styles.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

async function inspectionRequest(path, options = {}) {
  const token = getToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  if (!response.ok) {
    let message = `Inspection request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
    } catch { /* Use HTTP status if response is not JSON. */ }
    throw new Error(message);
  }
  return response;
}

function severityLevel(score) {
  if (score == null || score === "" || typeof score === "boolean" || !Number.isFinite(Number(score)) || Number(score) < 0 || Number(score) > 100) return null;
  return Number(score) >= 75 ? "Critical" : Number(score) >= 50 ? "High" : Number(score) >= 25 ? "Moderate" : "Low";
}

function mapInspection(item) {
  return {
    id: item.id,
    asset: item.asset,
    assetId: item.asset_id,
    image: null,
    imageUrl: item.image_url,
    fileName: item.image_filename,
    notes: item.notes || "",
    date: new Date(item.created_at).toLocaleDateString(),
    detection: item.yolo_results,
    segmentation: item.yolo_results?.unet || null,
    crackType: item.yolo_results?.crack_type || null,
    multiclass: item.yolo_results?.multiclass || null,
    severity: item.yolo_results?.severity || null,
    calibration: item.yolo_results?.calibration || null,
    savedXai: item.yolo_results?.efficientnetv2_xai || null,
    quality: item.quality_results,
    preprocessing: item.preprocessing_results,
    uploadMessage: "Image uploaded and preprocessed successfully.",
  };
}

function AssetDamageMap({ assets, onSelectAsset }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(null);
  const selectRef = useRef(onSelectAsset);
  useEffect(() => { selectRef.current = onSelectAsset; }, [onSelectAsset]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current).setView([15.82, 78.045], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    markersRef.current = L.layerGroup().addTo(map);
    // Resize after the tab has been laid out.
    const handle = requestAnimationFrame(() => map.invalidateSize());
    return () => {
      cancelAnimationFrame(handle);
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
    };
  }, []);

  useEffect(() => {
    const layer = markersRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    const positions = [];
    for (const asset of assets) {
      if (asset.latitude == null || asset.longitude == null) continue;
      const lat = Number(asset.latitude), lng = Number(asset.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const marker = L.marker([lat, lng], {
        icon: L.divIcon({
          className: "infra-map-marker",
          html: '<span aria-hidden="true">📍</span>',
          iconSize: [34, 38], iconAnchor: [17, 36],
        }),
        title: asset.name,
      });
      const popup = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = asset.name;
      const location = document.createElement("p");
      location.textContent = asset.location;
      location.style.margin = "5px 0 0";
      popup.append(heading, location);
      marker.bindPopup(popup);
      marker.on("click", () => selectRef.current(asset.id));
      marker.addTo(layer);
      positions.push([lat, lng]);
    }
    if (positions.length > 1) map.fitBounds(positions, { padding: [35, 35], maxZoom: 14 });
    else if (positions.length === 1) map.setView(positions[0], 14);
  }, [assets]);

  return <div ref={containerRef} className="infra-map-canvas" aria-label="Infrastructure asset map" />;
}





// Task 10: descriptive analytics from saved inspections; no inferred missing measurements.
function DamageAnalytics({ assets, history, historyBusy, historyError, onOpen }) {
  const [assetId, setAssetId] = useState("all");
  const [category, setCategory] = useState("all");
  const [sortOrder, setSortOrder] = useState("oldest");
  const num = v => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  const classes = ["Longitudinal", "Transverse", "Alligator", "Pothole"];
  const filtered = history.filter(i => assetId === "all" || String(i.assetId) === assetId);
  const records = [...filtered].sort((a,b) => sortOrder === "oldest" ? Number(a.id)-Number(b.id) : Number(b.id)-Number(a.id));
  const classCount = (i, name) => {
    const counts = i.multiclass?.class_counts;
    if (!counts) return null;
    const key = Object.keys(counts).find(k => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? 0 : num(counts[key]);
  };
  const shown = records.filter(i => category === "all" || (classCount(i, category) ?? 0) > 0);
  const available = (getter) => filtered.map(getter).filter(v => v !== null);
  const coverages = available(i => num(i.segmentation?.crack_percentage));
  const severities = available(i => num(i.severity?.severity_score));
  const boxes = available(i => num(i.detection?.total_cracks));
  const avg = values => values.length ? values.reduce((a,b) => a+b, 0)/values.length : null;
  const fmt = (v, suffix = "") => v === null ? "Not available" : `${v.toFixed(2)}${suffix}`;
  const counts = classes.map(name => ({
    name, total: filtered.reduce((sum,i) => sum + (classCount(i,name) ?? 0), 0),
    available: filtered.filter(i => classCount(i,name) !== null).length
  }));
  const severityBands = [
    {name:"Critical (≥75)", count:severities.filter(v => severityLevel(v) === "Critical").length},
    {name:"High (50–74.99)", count:severities.filter(v => severityLevel(v) === "High").length},
    {name:"Moderate (25–49.99)", count:severities.filter(v => severityLevel(v) === "Moderate").length},
    {name:"Low (<25)", count:severities.filter(v => severityLevel(v) === "Low").length},
    {name:"Not assessed", count:filtered.length-severities.filter(v => severityLevel(v) !== null).length}
  ];
  const series = [...filtered].sort((a,b) => Number(a.id)-Number(b.id))
    .map(i => ({id:i.id, date:i.date, coverage:num(i.segmentation?.crack_percentage), severity:num(i.severity?.severity_score)}));
  const bar = (n,max,color) => <div style={{height:11, flex:1, borderRadius:20, background:"#e9edf4", overflow:"hidden"}}>
    <div style={{width:`${max ? Math.min(100,n/max*100) : 0}%`,height:"100%",background:color}} /></div>;
  const exportCsv = () => {
    const columns = ["Inspection ID","Asset ID","Asset","Date","Image","YOLO boxes","U-Net coverage (%)","Severity score",
      ...classes.map(c => `${c} detections`),"Crack area (px2)","Crack length (px)","Average width (px)","Maximum width (px)"];
    const values = shown.map(i => [i.id,i.assetId,i.asset || assets.find(a => String(a.id) === String(i.assetId))?.name || "",
      i.date,i.fileName,num(i.detection?.total_cracks),num(i.segmentation?.crack_percentage),
      num(i.severity?.severity_score),...classes.map(c => classCount(i,c)),
      num(i.segmentation?.geometry?.crack_area_pixels),num(i.segmentation?.geometry?.crack_length_pixels),
      num(i.segmentation?.geometry?.average_width_pixels),num(i.segmentation?.geometry?.maximum_width_pixels)]);
    const cell = v => `"${String(v === null || v === undefined ? "" : v).replaceAll('"','""')}"`;
    const csv = [columns,...values].map(row => row.map(cell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
    const a = document.createElement("a"); a.href=url; a.download="infrascan-damage-analytics.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  return <>
    <p className="eyebrow">DAMAGE ANALYTICS</p>
    <div className="heading"><div><h1>Damage Analytics</h1>
      <p>Explore stored AI damage predictions, trends, and inspection-level measurements.</p></div>
      <button type="button" onClick={exportCsv} disabled={historyBusy || Boolean(historyError) || shown.length === 0}>Export CSV</button></div>
    <div className="notice">These analytics describe saved model outputs, not confirmed physical deterioration. Repeated images or different camera scales can distort trends. Pixel dimensions are not physical measurements without calibration.</div>
    {historyBusy && <p>Loading inspection data...</p>}
    {historyError && <p role="alert" style={{color:"#b42318"}}>Inspection history unavailable: {historyError}. Analytics may be incomplete.</p>}
    <div className="card" style={{marginBottom:18}}>
      <div style={{display:"flex",gap:16,flexWrap:"wrap"}}>
        <label style={{flex:"1 1 230px"}}><strong>Infrastructure asset</strong>
          <select aria-label="Analytics asset filter" value={assetId} onChange={e=>setAssetId(e.target.value)} style={{display:"block",width:"100%",marginTop:8}}>
            <option value="all">All assets</option>{assets.map(a=><option key={a.id} value={String(a.id)}>{a.name} (#{a.id})</option>)}
          </select></label>
        <label style={{flex:"1 1 180px"}}><strong>Damage category</strong>
          <select aria-label="Analytics category filter" value={category} onChange={e=>setCategory(e.target.value)} style={{display:"block",width:"100%",marginTop:8}}>
            <option value="all">All categories</option>{classes.map(c=><option key={c} value={c}>{c}</option>)}
          </select></label>
        <label style={{flex:"1 1 180px"}}><strong>Inspection order</strong>
          <select aria-label="Analytics inspection order" value={sortOrder} onChange={e=>setSortOrder(e.target.value)} style={{display:"block",width:"100%",marginTop:8}}>
            <option value="oldest">Oldest first</option><option value="newest">Newest first</option>
          </select></label>
      </div>
      <small>Category filter applies to the inspection table and CSV; summary statistics describe all inspections for the selected asset.</small>
    </div>
    <div className="stats">
      <div className="card"><p>SAVED INSPECTIONS</p><h1>{filtered.length}</h1></div>
      <div className="card"><p>AVERAGE CRACK COVERAGE</p><h2>{fmt(avg(coverages),"%")}</h2><small>{coverages.length} measured inspections</small></div>
      <div className="card"><p>AVERAGE YOLO BOXES</p><h2>{fmt(avg(boxes))}</h2><small>{boxes.length} measured inspections</small></div>
      <div className="card"><p>AVERAGE PRIORITY SCORE</p><h2>{fmt(avg(severities))}</h2><small>{severities.length} assessed inspections</small></div>
    </div>
    <div className="results-grid" style={{marginTop:18}}>
      <section className="card"><h2>Damage category detections</h2>
        <p><small>Summed multi-class model boxes; repeated defects may be counted across inspections.</small></p>
        {counts.map((r,index)=><div key={r.name} style={{display:"flex",alignItems:"center",gap:10,margin:"16px 0"}}>
          <span style={{width:110,fontSize:13}}>{r.name}</span>
          {bar(r.total,Math.max(1,...counts.map(x=>x.total)),["#2563eb","#8b5cf6","#d97706","#dc2626"][index])}
          <strong style={{minWidth:25,textAlign:"right"}}>{r.total}</strong></div>)}
        <small>Multi-class results available for {filtered.filter(i=>i.multiclass?.class_counts != null).length} of {filtered.length} inspections.</small>
      </section>
      <section className="card"><h2>Severity score distribution</h2>
        <p><small>Demonstration review bands, not engineering safety thresholds.</small></p>
        {severityBands.map((r,index)=><div key={r.name} style={{display:"flex",alignItems:"center",gap:10,margin:"16px 0"}}>
          <span style={{width:150,fontSize:13}}>{r.name}</span>
          {bar(r.count,Math.max(1,...severityBands.map(x=>x.count)),["#a61b29","#e57b32","#d7a247","#268d80","#929bad"][index])}
          <strong style={{minWidth:25,textAlign:"right"}}>{r.count}</strong></div>)}
      </section>
    </div>
    <section className="card" style={{marginTop:18}}>
      <h2>Inspection trend: predicted crack coverage</h2>
      <p><small>Ordered by saved inspection ID; gaps mean no coverage value was recorded. This is not a validated physical progression timeline.</small></p>
      <div style={{display:"flex",alignItems:"end",gap:8,minHeight:205,overflowX:"auto",padding:"12px 4px 4px",borderBottom:"1px solid #dce4f0"}}>
        {series.map(i=><div key={i.id} style={{minWidth:55,flex:"1 0 55px",textAlign:"center"}}>
          <small style={{display:"block",marginBottom:5}}>{i.coverage===null?"N/A":`${i.coverage.toFixed(2)}%`}</small>
          <div style={{height:145,display:"flex",alignItems:"end",justifyContent:"center"}}>
            <div title={`Inspection #${i.id}: ${i.coverage===null?"Not available":`${i.coverage.toFixed(2)}%`}`}
              style={{width:"65%",height:i.coverage===null?3:`${Math.max(3,Math.min(100,i.coverage/Math.max(1,...coverages)*100))}%`,
                background:i.coverage===null?"#cbd5e1":"#2563eb",borderRadius:"5px 5px 0 0"}} /></div>
          <small style={{display:"block",marginTop:7}}>#{i.id}</small>
        </div>)}
      </div>
      {series.length===0 && <p>No saved inspections for the selected asset.</p>}
    </section>
    <section className="card" style={{marginTop:18}}>
      <h2>Inspection analytics records</h2>
      <div className="table-scroll"><table><thead><tr><th>Inspection</th><th>Asset</th><th>Date</th><th>YOLO boxes</th>
        <th>Coverage</th><th>Priority score</th><th>Damage categories</th><th>Action</th></tr></thead>
        <tbody>{shown.map(i=><tr key={i.id}><td>#{i.id}</td>
          <td>{i.asset || assets.find(a=>String(a.id)===String(i.assetId))?.name || `Asset #${i.assetId}`}</td>
          <td>{i.date}</td><td>{num(i.detection?.total_cracks) ?? "Not available"}</td>
          <td>{fmt(num(i.segmentation?.crack_percentage),"%")}</td>
          <td>{fmt(num(i.severity?.severity_score))}</td>
          <td>{i.multiclass?.class_counts == null ? "Not available" :
            classes.filter(c=>(classCount(i,c) ?? 0)>0).map(c=>`${c}: ${classCount(i,c)}`).join(", ") || "No detections"}</td>
          <td><button type="button" onClick={()=>onOpen(i)}>View Results</button></td></tr>)}</tbody></table></div>
      {shown.length===0 && <p>No inspection records match the selected filters.</p>}
    </section>
  </>;
}

// Task 9: inspection dashboard derived from the existing asset and inspection API data.
function InspectionDashboard({ assets, history, assetLoading, assetError, historyBusy, historyError, onOpen, onAssets, onNewInspection }) {
  const [assetFilter, setAssetFilter] = useState("all");
  const numeric = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const visible = assetFilter === "all" ? history : history.filter(item => String(item.assetId) === assetFilter);
  const selectedAssets = assetFilter === "all" ? assets : assets.filter(asset => String(asset.id) === assetFilter);
  const inspectedIds = new Set(visible.map(item => String(item.assetId)));
  const assessed = visible.filter(item => numeric(item.severity?.severity_score) !== null);
  const coverages = visible.map(item => numeric(item.segmentation?.crack_percentage)).filter(value => value !== null);
  const averageCoverage = coverages.length ? coverages.reduce((sum, value) => sum + value, 0) / coverages.length : null;
  const categories = ["Longitudinal", "Transverse", "Alligator", "Pothole"];
  const categoryTotals = categories.map(name => ({
    name,
    total: visible.reduce((sum, item) => {
      const counts = item.multiclass?.class_counts;
      if (!counts) return sum;
      const key = Object.keys(counts).find(key => key.toLowerCase() === name.toLowerCase());
      return sum + (numeric(key ? counts[key] : null) || 0);
    }, 0),
  }));
  const withClassData = visible.filter(item => item.multiclass?.class_counts != null).length;
  const latestByAsset = selectedAssets.map(asset => {
    const records = visible.filter(item => String(item.assetId) === String(asset.id));
    const latest = records.sort((a, b) => Number(b.id) - Number(a.id))[0];
    const score = numeric(latest?.severity?.severity_score);
    const band = severityLevel(score) || "Needs assessment";
    return { asset, latest, score, band };
  });
  const bands = ["Critical", "High", "Moderate", "Low", "Needs assessment"].map(name => ({ name, count: latestByAsset.filter(row => row.band === name).length }));
  const inspectedCount = latestByAsset.filter(row => Boolean(row.latest)).length;
  const fullyMeasured = visible.filter(item => numeric(item.detection?.total_cracks) !== null && numeric(item.segmentation?.crack_percentage) !== null).length;
  const withoutSeverity = visible.length - assessed.length;
  const exportDashboard = () => {
    const header = ["Asset ID", "Asset name", "Location", "Inspections", "Latest inspection", "Latest date", "Review priority", "Priority score", "Latest crack coverage (%)", "Latest YOLO boxes"];
    const rows = latestByAsset.map(({asset, latest, band, score}) => [asset.id, asset.name, asset.location,
      visible.filter(item => String(item.assetId) === String(asset.id)).length, latest?.id ?? "", latest?.date ?? "", band, score ?? "",
      numeric(latest?.segmentation?.crack_percentage) ?? "", numeric(latest?.detection?.total_cracks) ?? ""]);
    const quote = value => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [header, ...rows].map(row => row.map(quote).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], {type:"text/csv;charset=utf-8"}));
    const link = document.createElement("a"); link.href = url; link.download = "infrascan-dashboard-assets.csv";
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const recent = [...visible].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 6);
  const bar = (value, maximum, color) => <div style={{height: 10, borderRadius: 20, background: "#e9edf4", overflow: "hidden", flex: 1}}>
    <div style={{width: `${maximum ? (value / maximum) * 100 : 0}%`, height: "100%", background: color, borderRadius: 20}} />
  </div>;
  return <>
    <p className="eyebrow">INSPECTION OVERVIEW</p>
    <div className="heading"><div><h1>Infrastructure Inspection Dashboard</h1><p>Overview of saved inspections, model outputs and assets.</p></div>
      <div className="dashboard-actions"><button type="button" onClick={exportDashboard} disabled={assetLoading || historyBusy || Boolean(assetError) || Boolean(historyError)}>Export Asset Summary CSV</button>{onNewInspection && <button type="button" className="primary" onClick={onNewInspection}>+ New Inspection</button>}</div></div>
    <div className="notice">Dashboard statistics summarize stored AI predictions and inspection records. Repeated images may be counted more than once; predictions and priority bands are not verified physical damage or structural safety ratings.</div>
    {(assetLoading || historyBusy) && <p>Loading dashboard data...</p>}
    {assetError && <p role="alert" style={{color:"#b42318"}}>Assets could not be loaded: {assetError}</p>}
    {historyError && <p role="alert" style={{color:"#b42318"}}>Inspection history could not be loaded: {historyError}. Dashboard results may be incomplete.</p>}
    <div className="card" style={{marginBottom:18}}><label htmlFor="dashboard-asset-filter"><strong>Filter by infrastructure asset</strong></label>
      <select id="dashboard-asset-filter" value={assetFilter} onChange={event => setAssetFilter(event.target.value)} style={{display:"block", width:"100%", marginTop:8}}>
        <option value="all">All assets</option>{assets.map(asset => <option key={asset.id} value={String(asset.id)}>{asset.name} (#{asset.id})</option>)}
      </select></div>
    <div className="stats">
      <div className="card"><p>REGISTERED ASSETS</p><h1>{selectedAssets.length}</h1></div>
      <div className="card"><p>SAVED INSPECTIONS</p><h1>{visible.length}</h1></div>
      <div className="card"><p>ASSETS INSPECTED</p><h1>{selectedAssets.filter(asset => inspectedIds.has(String(asset.id))).length}</h1></div>
      <div className="card"><p>PRIORITY ASSESSED</p><h1>{assessed.length}</h1></div>
    </div>
    <div className="stats">
      <div className="card"><p>AVERAGE PREDICTED COVERAGE</p><h2>{averageCoverage === null ? "Not available" : `${averageCoverage.toFixed(2)}%`}</h2><small>Across {coverages.length} inspections with U-Net coverage</small></div>
      <div className="card"><p>INSPECTIONS WITH DAMAGE CLASSES</p><h2>{withClassData}</h2><small>Of {visible.length} saved inspections</small></div>
      <div className="card"><p>ASSETS NEEDING ASSESSMENT</p><h2>{bands.find(b => b.name === "Needs assessment")?.count ?? 0}</h2><small>Based on latest inspection per asset</small></div>
    </div>
    <section className="card" style={{marginTop:18}}>
      <h2>Inspection completeness</h2>
      <p><small>Counts describe saved records; missing AI measurements are not treated as zero.</small></p>
      <div className="dashboard-completeness">
        <div><strong>{inspectedCount} / {selectedAssets.length}</strong><span>Assets with saved inspections</span></div>
        <div><strong>{fullyMeasured} / {visible.length}</strong><span>Inspections with YOLO and U-Net measurements</span></div>
        <div><strong>{withoutSeverity}</strong><span>Inspections without severity scores</span></div>
        <div><strong>{withClassData} / {visible.length}</strong><span>Inspections with multi-class predictions</span></div>
      </div>
    </section>
    <section className="card" style={{marginTop:18}}>
      <h2>Infrastructure asset status</h2>
      <p><small>Latest saved inspection per asset. Priority is advisory and does not indicate structural safety.</small></p>
      <div className="table-scroll"><table><thead><tr><th>Asset</th><th>Inspections</th><th>Latest inspection</th><th>Review priority</th><th>Crack coverage</th><th>Action</th></tr></thead>
      <tbody>{latestByAsset.map(({asset, latest, band}) => <tr key={asset.id}>
        <td><strong>{asset.name}</strong><div><small>{asset.location || "Location unavailable"}</small></div></td>
        <td>{visible.filter(item => String(item.assetId) === String(asset.id)).length}</td>
        <td>{latest ? `#${latest.id} · ${latest.date}` : "Not inspected"}</td>
        <td><span className="dashboard-priority">{band}</span></td>
        <td>{numeric(latest?.segmentation?.crack_percentage) === null ? "Not available" : `${numeric(latest.segmentation.crack_percentage).toFixed(2)}%`}</td>
        <td>{latest ? <button type="button" onClick={() => onOpen(latest)}>View Results</button> : onNewInspection ? <button type="button" onClick={onNewInspection}>New Inspection</button> : "Not inspected"}</td>
      </tr>)}</tbody></table></div>
      {!selectedAssets.length && <p>No infrastructure assets match the selected filter.</p>}
    </section>
    <div className="results-grid" style={{marginTop:18}}>
      <section className="card"><h2>Asset review priority</h2><p><small>Latest saved inspection per asset; demonstration thresholds.</small></p>
        {bands.map((entry, index) => <div key={entry.name} style={{display:"flex", alignItems:"center", gap:12, margin:"15px 0"}}>
          <span style={{width:125, fontSize:13}}>{entry.name}</span>{bar(entry.count, Math.max(1, ...bands.map(b => b.count)), ["#a61b29", "#e57b32", "#d6a34c", "#218a80", "#8b96aa"][index])}
          <strong style={{minWidth:25, textAlign:"right"}}>{entry.count}</strong></div>)}
        <small>Critical ≥75, high ≥50, moderate ≥25, low below 25; unavailable scores need assessment.</small>
      </section>
      <section className="card"><h2>Detected damage categories</h2><p><small>Sum of saved multi-class model detections, not unique defects.</small></p>
        {categoryTotals.map((entry, index) => <div key={entry.name} style={{display:"flex", alignItems:"center", gap:12, margin:"15px 0"}}>
          <span style={{width:125, fontSize:13}}>{entry.name}</span>{bar(entry.total, Math.max(1, ...categoryTotals.map(c => c.total)), ["#2563eb", "#8b5cf6", "#d97706", "#dc2626"][index])}
          <strong style={{minWidth:25, textAlign:"right"}}>{entry.total}</strong></div>)}
        {withClassData === 0 && <p>No multi-class results available for the selected inspections.</p>}
      </section>
    </div>
    <section className="card" style={{marginTop:18}}><div className="heading"><h2>Recent inspections</h2><button type="button" onClick={onAssets}>View Assets</button></div>
      <div className="table-scroll"><table><thead><tr><th>Inspection</th><th>Asset</th><th>Date</th><th>YOLO boxes</th><th>U-Net coverage</th><th>Priority score</th><th>Action</th></tr></thead>
        <tbody>{recent.map(item => <tr key={item.id}><td>#{item.id}</td><td>{item.asset || assets.find(a => String(a.id) === String(item.assetId))?.name || `Asset #${item.assetId}`}</td>
          <td>{item.date}</td><td>{numeric(item.detection?.total_cracks) ?? "Not available"}</td>
          <td>{numeric(item.segmentation?.crack_percentage) === null ? "Not available" : `${numeric(item.segmentation.crack_percentage).toFixed(2)}%`}</td>
          <td>{numeric(item.severity?.severity_score) === null ? "Not available" : `${numeric(item.severity.severity_score).toFixed(2)} / 100`}</td>
          <td><button type="button" onClick={() => onOpen(item)}>View Results</button></td></tr>)}</tbody></table></div>
      {recent.length === 0 && !historyBusy && <p>No saved inspections for this selection.</p>}
    </section>
  </>;
}

// Task 8: a review queue derived from saved inspection assessments.
// Rankings are advisory and do not authorize repair or determine structural safety.
function MaintenancePrioritization({ assets, history, historyBusy, historyError, onOpen }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [reviewed, setReviewed] = useState({}); // Session-only review acknowledgements.
  const numberOrNull = value => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const rows = assets.map(asset => {
    const inspections = history.filter(i => String(i.assetId) === String(asset.id)).sort((a,b) => Number(b.id) - Number(a.id));
    const latest = inspections[0] || null;
    const score = numberOrNull(latest?.severity?.severity_score);
    const level = latest?.severity?.severity_level || null;
    const coverage = numberOrNull(latest?.segmentation?.crack_percentage);
    const count = numberOrNull(latest?.multiclass?.total_detections);
    // Only use a score calculated by the existing backend; never synthesize one from missing fields.
    const band = severityLevel(score) ? `${severityLevel(score)} review priority` : "Needs assessment";
    const recommendation = !severityLevel(score)
      ? "Schedule a new inspection to obtain a current priority assessment."
      : latest?.severity?.recommendation || (score >= 75 ? "Arrange urgent professional assessment." : score >= 50 ? "Prioritize professional inspection." : score >= 25 ? "Schedule a detailed field inspection." : "Continue routine monitoring.");
    return { asset, latest, inspections, score, level, coverage, count, band, recommendation };
  }).sort((a,b) => {
    const priority = { "Critical review priority": 0, "High review priority": 1, "Moderate review priority": 2, "Low review priority": 3, "Needs assessment": 4 };
    return priority[a.band] - priority[b.band] || (b.score ?? -1) - (a.score ?? -1) || Number(a.asset.id) - Number(b.asset.id);
  });
  const shown = rows.filter(r => (filter === "all" || r.band === filter) &&
    `${r.asset.name} ${r.asset.location} ${r.asset.type}`.toLowerCase().includes(query.toLowerCase()));
  const exportCsv = () => {
    const columns = ["Asset ID", "Asset", "Location", "Latest inspection ID", "Priority band", "Backend priority score", "Backend priority level", "Crack coverage percent", "Multiclass detections", "Recommendation"];
    const quote = value => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const records = rows.map(r => [r.asset.id, r.asset.name, r.asset.location, r.latest?.id, r.band, r.score, r.level, r.coverage, r.count, r.recommendation]);
    const csv = [columns, ...records].map(line => line.map(quote).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "infrascan-maintenance-review.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <>
    <p className="eyebrow">MAINTENANCE REVIEW</p>
    <h1>Maintenance Prioritization</h1>
    <p>Review queue based on the <strong>latest saved inspection per asset</strong>. The existing backend severity score determines the order; missing assessments are listed separately.</p>
    <div className="notice">These scores are unvalidated visual-inspection heuristics, not structural safety ratings or repair instructions. Confirm the same asset and location, model output, and site conditions before scheduling maintenance. A qualified engineer must decide urgency and repairs.</div>
    {historyBusy && <p>Loading inspection history...</p>}
    {historyError && <p role="alert" style={{color:"#b42318"}}>Could not load inspections: {historyError}. Rankings may be incomplete.</p>}
    <div className="stats">
      <div className="card"><p>ASSETS IN QUEUE</p><h1>{rows.length}</h1></div>
      <div className="card"><p>CRITICAL REVIEW PRIORITY</p><h1>{rows.filter(r => r.band === "Critical review priority").length}</h1></div>
      <div className="card"><p>HIGH REVIEW PRIORITY</p><h1>{rows.filter(r => r.band === "High review priority").length}</h1></div>
      <div className="card"><p>MODERATE REVIEW PRIORITY</p><h1>{rows.filter(r => r.band === "Moderate review priority").length}</h1></div>
      <div className="card"><p>NEEDS ASSESSMENT</p><h1>{rows.filter(r => r.band === "Needs assessment").length}</h1></div>
    </div>
    <div className="card">
      <div className="heading"><h2>Asset review queue</h2><button type="button" onClick={exportCsv} disabled={historyBusy || Boolean(historyError)}>Export CSV</button></div>
      <div style={{display:"flex", gap:12, flexWrap:"wrap", marginBottom:16}}>
        <input aria-label="Search assets in review queue" placeholder="Search asset or location" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Filter review priority" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">All priorities</option>
          <option value="Critical review priority">Critical review priority</option>
          <option value="High review priority">High review priority</option>
          <option value="Moderate review priority">Moderate review priority</option>
          <option value="Low review priority">Low review priority</option>
          <option value="Needs assessment">Needs assessment</option>
        </select>
      </div>
      <div className="table-scroll"><table>
        <thead><tr><th>Asset</th><th>Latest inspection</th><th>Review priority</th><th>Score</th><th>Coverage</th><th>Damage regions</th><th>Action</th></tr></thead>
        <tbody>{shown.map(r => <tr key={r.asset.id}>
          <td><strong>{r.asset.name}</strong><div><small>{r.asset.location}</small></div></td>
          <td>{r.latest ? <>#{r.latest.id}<div><small>{r.latest.date}</small></div></> : "None"}</td>
          <td><strong>{r.band}</strong>{r.level && <div><small>Backend level: {r.level}</small></div>}</td>
          <td>{r.score === null ? "Not available" : `${r.score.toFixed(2)} / 100`}</td>
          <td>{r.coverage === null ? "Not available" : `${r.coverage.toFixed(2)}%`}</td>
          <td>{r.count === null ? "Not available" : r.count}</td>
          <td>{r.latest && <button type="button" onClick={() => onOpen(r.latest)}>View Results</button>}</td>
        </tr>)}</tbody>
      </table></div>
      {shown.length === 0 && <p>No matching assets.</p>}
    </div>
    <h2>Recommended review workflow</h2>
    {shown.map(r => <section className="card" key={r.asset.id} style={{marginBottom:14}}>
      <h3>{r.asset.name} · {r.band}</h3>
      <p><strong>Suggested next step:</strong> {r.recommendation}</p>
      <p><small>Review the saved inspection, verify the actual damage on site, document the engineer's decision, then schedule work through your approved maintenance process.</small></p>
      <label style={{display:"flex", alignItems:"center", gap:8}}>
        <input type="checkbox" checked={Boolean(reviewed[r.asset.id])} onChange={e => setReviewed(prev => ({...prev, [r.asset.id]: e.target.checked}))} />
        Mark as reviewed in this session
      </label>
    </section>)}
    <small>Priority bands are demonstration thresholds applied to the saved backend score: critical ≥75, high ≥50, moderate ≥25, low below 25. They are not validated engineering thresholds. Review checkboxes are temporary and are not saved to PostgreSQL.</small>
  </>;
}

// Historical comparisons are descriptive model-output differences, not verified deterioration.
function ModelImageComparison({ records }) {
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState("yolo");
  const [position, setPosition] = useState(50);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const id = records.some(r => String(r.id) === selected) ? selected : String(records.at(-1)?.id || "");
  useEffect(() => {
    setResult(null); setError(""); setPosition(50);
    if (!id) return;
    const controller = new AbortController();
    const urls = [];
    const request = path => inspectionRequest(path, {signal: controller.signal});
    async function image(path) {
      if (!path) throw new Error("Saved image unavailable.");
      const blob = await (await request(path)).blob();
      if (controller.signal.aborted) throw new Error("Cancelled");
      const url = URL.createObjectURL(blob); urls.push(url); return url;
    }
    async function load() {
      const data = await (await request(`/api/inspections/${id}`)).json();
      const saved = data.yolo_results || {};
      const xai = saved.efficientnetv2_xai || {};
      let original, output, boxes = [], width, height;
      if (mode === "xai") {
        original = await image(xai.cropped_image_url);
        output = await image(xai.heatmap_overlay_url);
      } else {
        original = await image(data.image_url);
        if (mode === "overlay" || mode === "mask") {
          output = saved.unet?.[mode === "overlay" ? "overlay_image" : "mask_image"];
          if (typeof output !== "string" || !/^data:image\/(png|jpeg);base64,/.test(output)) throw new Error("This inspection has no saved segmentation image.");
        } else {
          const detection = mode === "multi" ? saved.multiclass : saved;
          if (!Array.isArray(detection?.detections)) throw new Error("No saved detection results for this model.");
          width = Number(detection.image_width); height = Number(detection.image_height);
          if (!(width > 0 && height > 0)) throw new Error("Saved detection dimensions unavailable.");
          boxes = detection.detections; output = original;
        }
      }
      if (!controller.signal.aborted) setResult({id, mode, original, output, boxes, width, height, classification: saved.crack_type});
    }
    load().catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => { controller.abort(); urls.forEach(u => URL.revokeObjectURL(u)); };
  }, [id, mode, records.find(r => String(r.id) === id)]);
  const ready = result?.id === id && result?.mode === mode;
  if (!records.length) return null;
  return <section className="card model-image-comparison">
    <h2>Original vs AI Model Output</h2>
    <p>Compare saved predictions against the same source image. Drag the divider or use the arrow keys.</p>
    <div className="model-compare-controls">
      <label>Saved inspection<select value={id} onChange={e => setSelected(e.target.value)}>{records.map(r => <option key={r.id} value={String(r.id)}>#{r.id} · {r.date}</option>)}</select></label>
      <label>Model output<select value={mode} onChange={e => setMode(e.target.value)}>
        <option value="yolo">YOLO crack detection</option><option value="overlay">U-Net segmentation overlay</option><option value="mask">U-Net binary mask</option><option value="multi">YOLO11n multi-class detection</option><option value="xai">EfficientNetV2 occlusion sensitivity</option>
      </select></label>
    </div>
    {error ? <p role="alert">{error}</p> : !ready ? <p>Loading saved model output...</p> : <>
      <div className="model-compare-labels"><strong>{mode === "xai" ? "Original crop" : "Original image"}</strong><strong>AI model output</strong></div>
      <div className="model-compare-stage">
        <img src={result.original} alt="Original inspection" onError={() => setError("Original image could not be decoded.")} />
        <div className="model-compare-layer" style={{clipPath: `inset(0 0 0 ${position}%)`}}>
          <img src={result.output} alt="Saved model visualization" onError={() => setError("Model output could not be decoded.")} />
          {result.boxes.map((d,i) => {
            const b = d.bbox;
            if (!b || ![b.x,b.y,b.width,b.height].every(v => Number.isFinite(Number(v))) || b.width <= 0 || b.height <= 0) return null;
            return <div key={i} className="yolo-box" style={{left:`${b.x/result.width*100}%`,top:`${b.y/result.height*100}%`,width:`${b.width/result.width*100}%`,height:`${b.height/result.height*100}%`}}><span className="yolo-label">{d.class || "Crack"}{Number.isFinite(Number(d.confidence)) ? ` ${(Number(d.confidence)*100).toFixed(1)}%` : ""}</span></div>;
          })}
        </div>
        <div className="model-compare-divider" style={{left:`${position}%`}}><span>↔</span></div>
        <input className="model-compare-drag" type="range" min="0" max="100" value={position} onChange={e => setPosition(Number(e.target.value))} aria-label="Original versus model output divider" />
      </div>
      <div className="model-compare-labels"><span>Original {position}% · Output {100-position}%</span><button type="button" onClick={() => setPosition(50)}>Reset slider</button></div>
      {result.classification && <p>MobileNetV2 classification: {result.classification.predicted_class || "Not available"} {Number.isFinite(result.classification.confidence) ? `(${(result.classification.confidence*100).toFixed(1)}%)` : ""}</p>}
      {result.boxes.length === 0 && (mode === "yolo" || mode === "multi") && <p>No saved detections for this model.</p>}
      <small>Saved AI predictions are not verified structural damage. No new inference is performed.</small>
    </>}
  </section>;
}

function HistoricalComparison({ assets, history, historyBusy, historyError, onOpen }) {
  const [assetId, setAssetId] = useState("");
  const [olderId, setOlderId] = useState("");
  const [newerId, setNewerId] = useState("");
  const [images, setImages] = useState({});
  const [imageErrors, setImageErrors] = useState({});
  const records = history.filter(i => String(i.assetId) === assetId)
    .sort((a, b) => a.id - b.id);
  const older = records.find(i => String(i.id) === olderId);
  const newer = records.find(i => String(i.id) === newerId);
  useEffect(() => {
    setOlderId(records.length > 1 ? String(records[records.length - 2].id) : "");
    setNewerId(records.length ? String(records[records.length - 1].id) : "");
  }, [assetId, history]);
  useEffect(() => {
    let cancelled = false;
    const urls = [];
    setImages({});
    setImageErrors({});
    for (const item of [older, newer]) {
      if (!item) continue;
      if (item.image) { setImages(prev => ({ ...prev, [item.id]: item.image })); continue; }
      if (!item.imageUrl) { setImageErrors(prev => ({ ...prev, [item.id]: "No saved image URL" })); continue; }
      inspectionRequest(item.imageUrl).then(r => r.blob()).then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        setImages(prev => ({ ...prev, [item.id]: url }));
      }).catch(error => { if (!cancelled) setImageErrors(prev => ({ ...prev, [item.id]: error.message })); });
    }
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [olderId, newerId, history]);
  const numeric = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const metrics = [
    ["YOLO crack boxes", i => numeric(i.detection?.total_cracks), ""],
    ["U-Net crack coverage", i => numeric(i.segmentation?.crack_percentage), "%"],
    ["Crack area", i => numeric(i.segmentation?.geometry?.crack_area_pixels), " px²"],
    ["Estimated crack length", i => numeric(i.segmentation?.geometry?.crack_length_pixels), " px"],
    ["Average crack width", i => numeric(i.segmentation?.geometry?.average_width_pixels), " px"],
    ["Maximum crack width", i => numeric(i.segmentation?.geometry?.maximum_width_pixels), " px"],
    ["Heuristic priority score", i => numeric(i.severity?.severity_score), " / 100"],
  ];
  const categories = Array.from(new Set([older, newer].flatMap(i => Object.keys(i?.multiclass?.class_counts || {}))));
  const fmt = (v, suffix = "") => v == null ? "Not available" : `${Number(v.toFixed(2)).toLocaleString()}${suffix}`;
  const cell = (label, get, suffix = "") => {
    const a = older ? get(older) : null, b = newer ? get(newer) : null;
    return <tr key={label}><td>{label}</td><td>{fmt(a, suffix)}</td><td>{fmt(b, suffix)}</td>
      <td>{a == null || b == null ? "Not comparable" : `${b - a > 0 ? "+" : ""}${fmt(b - a, suffix)}`}</td></tr>;
  };
  const sameImage = older && newer && older.fileName === newer.fileName;
  return <>
    <p className="eyebrow">HISTORICAL COMPARISON</p>
    <h1>Historical Damage Comparison</h1>
    <p>Compare two saved model analyses for the same infrastructure asset.</p>
    <div className="card">
      {historyBusy && <p>Loading inspection history...</p>}
      {historyError && <p role="alert">{historyError}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginBottom: 20 }}>
        <label style={{ flex: "1 1 200px" }}>Infrastructure asset
          <select style={{ display: "block", width: "100%" }} value={assetId} onChange={e => setAssetId(e.target.value)}>
            <option value="">Select asset</option>
            {assets.map(a => <option key={a.id} value={String(a.id)}>{a.name} (#{a.id})</option>)}
          </select>
        </label>
        <label style={{ flex: "1 1 200px" }}>Earlier inspection
          <select style={{ display: "block", width: "100%" }} value={olderId} onChange={e => setOlderId(e.target.value)}>
            <option value="">Select inspection</option>
            {records.map(i => <option key={i.id} value={String(i.id)}>#{i.id} · {i.date}</option>)}
          </select>
        </label>
        <label style={{ flex: "1 1 200px" }}>Later inspection
          <select style={{ display: "block", width: "100%" }} value={newerId} onChange={e => setNewerId(e.target.value)}>
            <option value="">Select inspection</option>
            {records.map(i => <option key={i.id} value={String(i.id)}>#{i.id} · {i.date}</option>)}
          </select>
        </label>
      </div>
      {assetId && records.length < 2 && <p>At least two inspections are required for the historical trend comparison.</p>}
      {older && newer && older.id === newer.id && <p role="alert">Choose two different inspections.</p>}
      {older && newer && older.id !== newer.id && <>
        {older.id > newer.id && <p role="alert">The selected earlier inspection has a higher ID. Confirm the actual capture dates before interpreting changes.</p>}
        {sameImage && <p className="notice">Both inspections have the same image filename. Verify that these are different photographs of the same surface before interpreting changes.</p>}
        <div className="comparison" style={{ marginBottom: 20 }}>
          {[older, newer].map((item, idx) => <div key={item.id}>
            <h3>{idx === 0 ? "Earlier" : "Later"} · Inspection #{item.id}</h3>
            <p>{item.date} · {item.fileName || "Unnamed image"}</p>
            {images[item.id] ? <img src={images[item.id]} alt={`Saved inspection ${item.id}`} style={{ width: "100%", maxHeight: 350, objectFit: "contain" }} /> :
              <p>{imageErrors[item.id] ? `Image unavailable: ${imageErrors[item.id]}` : "Loading image..."}</p>}
            <button type="button" onClick={() => onOpen(item)}>View full results</button>
          </div>)}
        </div>
        <h2>Model measurement changes</h2>
        <div className="table-scroll"><table><thead><tr><th>Metric</th><th>Earlier</th><th>Later</th><th>Difference</th></tr></thead>
          <tbody>{metrics.map(([label, get, suffix]) => cell(label, get, suffix))}
            {categories.map(name => cell(`${name} detections`, i => numeric(i.multiclass?.class_counts?.[name]), ""))}
          </tbody></table></div>
        <p><strong>Earlier priority:</strong> {older.severity?.severity_level || "Not available"} · <strong>Later priority:</strong> {newer.severity?.severity_level || "Not available"}</p>
        <small>Differences are later minus earlier model predictions, not verified physical deterioration. Only compare equivalent road regions, camera scale, lighting and model versions. Pixel measurements are not physical dimensions without valid calibration. Missing metrics are never treated as zero; visual priority is not a structural safety rating.</small>
      </>}
    </div>
    <ModelImageComparison records={records} />
  </>;
}


// Authenticated, read-only report preview. Uses stored backend data, not synthetic values.
function InspectionReports({ history, historyBusy, historyError }) {
  const [selectedId, setSelectedId] = useState("");
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imageSrc, setImageSrc] = useState("");
  const [exportBusy, setExportBusy] = useState("");
  const [exportError, setExportError] = useState("");
  async function downloadReport(format) {
    if (!report || exportBusy) return;
    setExportBusy(format);
    setExportError("");
    try {
      const response = await inspectionRequest(`/api/reports/inspections/${report.inspection_id}/${format}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `infrascan-inspection-${report.inspection_id}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) { setExportError(e.message); }
    finally { setExportBusy(""); }
  }
  useEffect(() => {
    if (!selectedId) { setReport(null); setError(""); return; }
    let active = true;
    let blobUrl = "";
    setBusy(true); setError(""); setReport(null); setImageSrc("");
    inspectionRequest(`/api/reports/inspections/${selectedId}`).then(r => r.json()).then(async data => {
      if (!active) return;
      setReport(data);
      if (data.image_url) {
        try {
          const response = await inspectionRequest(data.image_url);
          const url = URL.createObjectURL(await response.blob());
          blobUrl = url;
          if (active) setImageSrc(url);
          else URL.revokeObjectURL(url);
        } catch { /* Report remains available if the image cannot be loaded. */ }
      }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [selectedId]);
  const value = v => v === null || v === undefined || v === "" ? "Not available" : String(v);
  const number = (v, unit = "") => v === null || v === undefined || v === "" || !Number.isFinite(Number(v))
    ? "Not available" : `${Number(v).toFixed(2)}${unit}`;
  const detail = (label, v) => <div className="report-detail" key={label}><span>{label}</span><strong>{value(v)}</strong></div>;
  const geom = report?.segmentation?.geometry || {};
  return <section className="inspection-reports">
    <div className="heading report-toolbar"><div><h1>Inspection Reports</h1><p>Generate a report from an existing saved inspection.</p></div>
      <div className="dashboard-actions" style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <button type="button" className="primary" disabled={!report || busy || Boolean(exportBusy)} onClick={() => downloadReport("pdf")}>{exportBusy === "pdf" ? "Preparing PDF..." : "Download PDF"}</button>
        <button type="button" disabled={!report || busy || Boolean(exportBusy)} onClick={() => downloadReport("csv")}>{exportBusy === "csv" ? "Preparing CSV..." : "Download CSV"}</button>
        <button type="button" disabled={!report || busy || Boolean(exportBusy)} onClick={() => downloadReport("xlsx")}>{exportBusy === "xlsx" ? "Preparing Excel..." : "Download Excel"}</button>
        <button type="button" disabled={!report || busy} onClick={() => window.print()}>Print</button>
      </div></div>
    <div className="card report-selector"><label htmlFor="report-inspection">Select inspection</label>
      <select id="report-inspection" value={selectedId} onChange={e => setSelectedId(e.target.value)}>
        <option value="">Choose a saved inspection</option>
        {history.map(item => <option key={item.id} value={item.id}>#{item.id} · {item.asset || `Asset ${item.assetId}`} · {item.date}</option>)}
      </select>
      {historyBusy && <p>Loading inspection list...</p>}
      {historyError && <p role="alert">Inspection history: {historyError}</p>}
    </div>
    {exportError && <p role="alert" style={{color:"#b42318"}}>Download failed: {exportError}</p>}
    {busy && <p>Generating report...</p>}
    {error && <p role="alert" style={{color:"#b42318"}}>Report unavailable: {error}</p>}
    {report && <article className="report-paper">
      <div className="report-brand"><strong>InfraScan</strong><span>Infrastructure Inspection Summary</span></div>
      <h2>Inspection #{report.inspection_id}</h2>
      <p>Recorded: {report.inspection_date ? new Date(report.inspection_date).toLocaleString() : "Not available"}</p>
      <h3>Infrastructure asset</h3>
      <div className="report-details">{detail("Asset", report.asset?.name)}{detail("Type", report.asset?.type)}
        {detail("Location", report.asset?.location)}{detail("Recorded condition", report.asset?.condition)}
        {detail("Image filename", report.image_filename)}</div>
      {imageSrc && <div className="report-image"><img src={imageSrc} alt={`Inspection ${report.inspection_id}`} /></div>}
      <h3>Damage analysis</h3>
      <div className="report-details">{detail("YOLO crack boxes", value(report.detection?.total_cracks))}
        {detail("U-Net crack coverage", number(report.segmentation?.crack_percentage,"%"))}
        {detail("Crack area", number(geom.crack_area_pixels," px²"))}
        {detail("Estimated crack length", number(geom.crack_length_pixels," px"))}
        {detail("Average crack width", number(geom.average_width_pixels," px"))}
        {detail("Maximum crack width", number(geom.maximum_width_pixels," px"))}</div>
      <h3>Damage categories</h3>
      {report.multiclass?.class_counts ? <div className="report-details">
        {Object.entries(report.multiclass.class_counts).map(([key,v])=>detail(key,v))}</div> : <p>Not available</p>}
      <h3>Severity and follow-up</h3>
      <div className="report-details">{detail("Severity score",number(report.severity?.severity_score," / 100"))}
        {detail("Severity level",report.severity?.severity_level)}</div>
      <p><strong>Recommendation:</strong> {value(report.severity?.recommendation)}</p>
      <h3>Additional results</h3>
      <div className="report-details">{detail("Crack type", report.crack_type?.predicted_class || report.crack_type?.class_name)}
        {detail("Image quality status", report.quality?.qc_status)}
        {detail("Calibration", report.calibration ? "Available" : "Not available")}
        {detail("Explainable AI", report.xai ? "Available" : "Not available")}</div>
      <h3>Inspection notes</h3><p>{value(report.notes)}</p>
      <p className="report-disclaimer">{report.disclaimer}</p>
    </article>}
  </section>;
}


function NotificationCenter({ data, busy, error, onRefresh, onRead, onReadAll, onOpenInspection }) {
  const notifications = data?.notifications || [];
  return <section>
    <p className="eyebrow">INSPECTION UPDATES</p>
    <div className="heading"><div><h1>Notifications & Alerts</h1><p>Saved inspection updates and advisory review reminders.</p></div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <button type="button" onClick={onRefresh} disabled={busy}>Refresh</button>
        <button type="button" onClick={onReadAll} disabled={busy || !(data?.unread_count)}>Mark All as Read</button>
      </div></div>
    <div className="notice">AI review scores are preliminary and do not establish structural safety or repair urgency. A qualified engineer must verify site conditions.</div>
    {busy && <p>Loading notifications...</p>}
    {error && <p role="alert" style={{color:"#b42318"}}>{error}</p>}
    <div className="stats"><div className="card"><p>UNREAD NOTIFICATIONS</p><h1>{data?.unread_count ?? 0}</h1></div>
      <div className="card"><p>NOTIFICATION HISTORY</p><h1>{notifications.length}</h1></div></div>
    <div style={{display:"grid",gap:12,marginTop:18}}>
      {notifications.map(item => <article className="card" key={item.id} style={{borderLeft:`4px solid ${item.priority === "critical" ? "#a61b29" : item.priority === "high" ? "#dc2626" : item.priority === "medium" ? "#d97706" : "#2563eb"}`,opacity:item.is_read ? .75 : 1}}>
        <div style={{display:"flex",alignItems:"start",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
          <div><strong>{item.title}</strong> {!item.is_read && <span style={{color:"#2563eb",fontSize:12}}>● Unread</span>}
            <p style={{margin:"8px 0"}}>{item.message}</p>
            <small>{item.created_at ? new Date(item.created_at).toLocaleString() : "Date unavailable"}</small></div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
            {item.inspection_id && <button type="button" onClick={() => onOpenInspection(item.inspection_id)}>View Inspection</button>}
            {!item.is_read && <button type="button" onClick={() => onRead(item.id)}>Mark as Read</button>}
          </div>
        </div>
      </article>)}
      {!busy && !notifications.length && <div className="card"><p>No notifications yet.</p></div>}
    </div>
  </section>;
}

const ROLE_LABELS = {admin:"Administrator", inspector:"Infrastructure Inspector", civil_engineer:"Civil Engineer", maintenance_engineer:"Maintenance Engineer", infrastructure_manager:"Infrastructure Manager"};
function UserManagement({user}) {
  const [users,setUsers] = useState([]);
  const [roles,setRoles] = useState([]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  async function load() {
    setBusy(true); setError("");
    try { const [u,r] = await Promise.all([adminAPI.users(),adminAPI.roles()]); setUsers(u); setRoles(r); }
    catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  useEffect(()=>{load();},[]);
  async function change(id,role) {
    if(!window.confirm("Assign this role to the selected user?")) return;
    setBusy(true); setError(""); setMessage("");
    try {const updated=await adminAPI.updateRole(id,role); setUsers(old=>old.map(u=>u.id===id?updated:u)); setMessage("Role updated successfully.");}
    catch(e){setError(e.message);} finally{setBusy(false);}
  }
  return <><div className="heading"><div><h1>User Management</h1><p>Assign authorized roles to registered users.</p></div><button onClick={load} disabled={busy}>Refresh</button></div>
  {error && <p role="alert">{error}</p>}{message && <p>{message}</p>}
  <div className="card table-scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td>{u.id}</td><td>{u.name}</td><td>{u.email}</td><td><select aria-label={`Role for ${u.name}`} value={u.role} disabled={busy || u.id===user.id} onChange={e=>change(u.id,e.target.value)}>{roles.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</select></td></tr>)}</tbody></table></div></>;
}

export default function App() {
  const [page, setPage] = useState("login");
  const [register, setRegister] = useState(false);
  const [user, setUser] = useState(null);
  const canWrite = ["admin", "inspector"].includes(user?.role);
  const canReview = canWrite || user?.role === "civil_engineer";
  const [authChecking, setAuthChecking] = useState(Boolean(getToken()));
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [assets, setAssets] = useState([]);
  const [assetLoading, setAssetLoading] = useState(true);
  const [assetError, setAssetError] = useState("");
  const [search, setSearch] = useState("");
  const [mapAssetId, setMapAssetId] = useState(null);
  const [selectedAsset, setSelectedAsset] = useState("");
  const [image, setImage] = useState("");
  const [fileName, setFileName] = useState("");
  const [notes, setNotes] = useState("");
  const [notificationData, setNotificationData] = useState({ notifications: [], unread_count: 0 });
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationError, setNotificationError] = useState("");
  async function refreshNotifications() {
    if (!getToken()) return;
    setNotificationBusy(true); setNotificationError("");
    try {
      const response = await inspectionRequest("/api/notifications");
      setNotificationData(await response.json());
    } catch (error) { setNotificationError(error.message); }
    finally { setNotificationBusy(false); }
  }
  async function markNotificationRead(id) {
    try { await inspectionRequest(`/api/notifications/${id}/read`, { method: "PATCH" }); await refreshNotifications(); }
    catch (error) { setNotificationError(error.message); }
  }
  async function markNotificationsRead() {
    try { await inspectionRequest("/api/notifications/read-all", { method: "PATCH" }); await refreshNotifications(); }
    catch (error) { setNotificationError(error.message); }
  }
  const [history, setHistory] = useState([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [result, setResult] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [efficientFile, setEfficientFile] = useState(null);
  const [efficientPrediction, setEfficientPrediction] = useState(null);
  const [efficientBusy, setEfficientBusy] = useState(false);
  const [efficientError, setEfficientError] = useState("");
  const [xaiResult, setXaiResult] = useState(null);
  const [xaiBusy, setXaiBusy] = useState(false);
  const [xaiError, setXaiError] = useState("");
  const [xaiSaved, setXaiSaved] = useState(false);
  const [efficientPreview, setEfficientPreview] = useState("");
  // Calibration is saved in the existing inspection JSON field.
  const [referenceMm, setReferenceMm] = useState("");
  const [referencePixels, setReferencePixels] = useState("");
  const [calibrationResult, setCalibrationResult] = useState(null);
  const [calibrationBusy, setCalibrationBusy] = useState(false);
  const [calibrationError, setCalibrationError] = useState("");


  useEffect(() => {
    return () => {
      if (efficientPreview) URL.revokeObjectURL(efficientPreview);
    };
  }, [efficientPreview]);

  useEffect(() => {
    let active = true;
    if (!getToken()) return;
    authAPI.getMe()
      .then(profile => {
        if (active) { setUser(profile); setPage(profile.role === "maintenance_engineer" ? "maintenance" : profile.role === "civil_engineer" ? "history" : profile.role === "inspector" ? "assets" : "dashboard"); }
      })
      .catch(() => { if (active) clearToken(); })
      .finally(() => { if (active) setAuthChecking(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setAssetLoading(true);
    setAssetError("");
    assetAPI.getAll()
      .then(data => { if (active) setAssets(data); })
      .catch(error => { if (active) setAssetError(error.message); })
      .finally(() => { if (active) setAssetLoading(false); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (user) refreshNotifications();
  }, [user?.id, history.length]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setHistoryBusy(true);
    setHistoryError("");
    inspectionRequest("/api/inspections?summary=true")
      .then(response => response.json())
      .then(items => { if (active) setHistory(items.map(mapInspection)); })
      .catch(error => { if (active) setHistoryError(error.message); })
      .finally(() => { if (active) setHistoryBusy(false); });
    return () => { active = false; };
  }, [user?.id]);

  async function readImageAsDataUrl(blob) {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(blob);
    });
  }

  async function loadSavedXai(savedXai) {
    if (!savedXai?.prediction || !savedXai?.explanation ||
        !savedXai.cropped_image_url || !savedXai.heatmap_overlay_url) return null;
    const [cropResponse, heatmapResponse] = await Promise.all([
      inspectionRequest(savedXai.cropped_image_url),
      inspectionRequest(savedXai.heatmap_overlay_url),
    ]);
    const [cropBlob, heatmapBlob] = await Promise.all([
      cropResponse.blob(), heatmapResponse.blob(),
    ]);
    const [cropImage, heatmapImage] = await Promise.all([
      readImageAsDataUrl(cropBlob), readImageAsDataUrl(heatmapBlob),
    ]);
    return {
      prediction: savedXai.prediction,
      explanation: { ...savedXai.explanation, heatmap_overlay: heatmapImage },
      cropImage,
    };
  }

  async function viewInspection(item) {
    setHistoryError("");
    try {
      const detail = await inspectionRequest(`/api/inspections/${item.id}`);
      item = { ...mapInspection(await detail.json()), image: item.image };
      let imageSource = item.image;
      if (!imageSource && item.imageUrl) {
        const response = await inspectionRequest(item.imageUrl);
        const blob = await response.blob();
        imageSource = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Could not read saved image."));
          reader.readAsDataURL(blob);
        });
      }
      if (!imageSource) throw new Error("Saved inspection image is unavailable.");
      const restored = { ...item, image: imageSource };
      setEfficientFile(null);
      setEfficientPrediction(null);
      setEfficientError("");
      setXaiResult(null);
      setXaiError("");
      setXaiSaved(false);
      setEfficientPreview("");
      if (item.savedXai) {
        try {
          const saved = await loadSavedXai(item.savedXai);
          if (saved) {
            setEfficientPrediction(saved.prediction);
            setXaiResult(saved.explanation);
            setEfficientPreview(saved.cropImage);
            setXaiSaved(true);
          }
        } catch (error) {
          setXaiError(`Saved XAI images could not be loaded: ${error.message}`);
        }
      }
      setReferenceMm(item.calibration?.reference_length_mm != null ? String(item.calibration.reference_length_mm) : "");
      setReferencePixels(item.calibration?.reference_length_pixels != null ? String(item.calibration.reference_length_pixels) : "");
      setCalibrationResult(item.calibration?.calibrated ? { inspectionId: item.id, data: item.calibration } : null);
      setCalibrationError("");
      setResult(restored);
      setPage("results");
    } catch (error) {
      setHistoryError(error.message || "Could not open inspection.");
    }
  }

  function logout() {
    setNotificationData({ notifications: [], unread_count: 0 });
    setNotificationError("");
    clearToken();
    setUser(null);
    setAssets([]);
    setAssetError("");
    setPassword("");
    setHistory([]);
    setHistoryError("");
    setResult(null);
    setEfficientFile(null);
    setEfficientPrediction(null);
    setEfficientError("");
    setXaiResult(null);
    setXaiError("");
    setXaiSaved(false);
    setEfficientPreview("");
    setSelectedFile(null);
    setPage("login");
  }

  async function addAsset() {
    if (!canWrite) return;
    const name = prompt("Enter asset name:");
    if (!name?.trim()) return;
    const type = prompt("Type: Road, Bridge or Building", "Road");
    if (type === null) return;
    if (!["Road", "Bridge", "Building"].includes(type)) {
      alert("Invalid asset type");
      return;
    }
    const location = prompt("Enter location:");
    if (!location?.trim()) return;
    try {
      const created = await assetAPI.create({
        name: name.trim(), type, location: location.trim(), condition: "Good"
      });
      setAssets(previous => [...previous, created]);
      setAssetError("");
    } catch (error) {
      setAssetError(error.message);
      alert(`Could not add asset: ${error.message}`);
    }
  }

  async function editAsset(asset) {
    if (!canWrite) return;
    const name = prompt("Edit asset name:", asset.name);
    if (!name?.trim()) return;
    try {
      const updated = await assetAPI.update(asset.id, {
        name: name.trim(), type: asset.type,
        location: asset.location, condition: asset.condition,
        latitude: asset.latitude, longitude: asset.longitude
      });
      setAssets(previous => previous.map(a => a.id === asset.id ? updated : a));
      setAssetError("");
    } catch (error) {
      setAssetError(error.message);
      alert(`Could not edit asset: ${error.message}`);
    }
  }

  async function deleteAsset(id) {
    if (!canWrite) return;
    if (!window.confirm("Delete this asset?")) return;
    try {
      await assetAPI.delete(id);
      setAssets(previous => previous.filter(a => a.id !== id));
      setAssetError("");
    } catch (error) {
      setAssetError(error.message);
      alert(`Could not delete asset: ${error.message}`);
    }
  }

  function uploadImage(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      alert("Please upload JPG or PNG only.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert("Maximum file size is 10 MB.");
      return;
    }
    setSelectedFile(file);
    setUploadError("");
    const reader = new FileReader();
    reader.onload = () => {
      setImage(reader.result);
      setFileName(file.name);
    };
    reader.readAsDataURL(file);
  }

  async function classifyEfficientNetV2() {
    if (!canReview) return;
    if (!efficientFile || efficientBusy) return;
    setEfficientBusy(true);
    setEfficientError("");
    setEfficientPrediction(null);
    setXaiResult(null);
    setXaiError("");
    setXaiSaved(false);
    try {
      const form = new FormData();
      form.append("file", efficientFile);
      const token = getToken();
      const response = await fetch(`${API_BASE}/api/classify/efficientnetv2`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(typeof data.detail === "string" ? data.detail : "EfficientNetV2 classification failed.");
      }
      if (!data.prediction?.predicted_class ||
          typeof data.prediction.confidence !== "number" ||
          !data.prediction.class_probabilities) {
        throw new Error("Unexpected EfficientNetV2 API response.");
      }
      setEfficientPrediction(data.prediction);
    } catch (error) {
      setEfficientError(error.message || "Classification failed.");
    } finally {
      setEfficientBusy(false);
    }
  }

  async function fileToDataUrl(file) {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read the cropped image."));
      reader.readAsDataURL(file);
    });
  }

  async function generateXaiHeatmap() {
    if (!canReview) return;
    if (!efficientFile || !efficientPrediction || xaiBusy) return;
    setXaiBusy(true);
    setXaiError("");
    setXaiResult(null);
    try {
      const form = new FormData();
      form.append("file", efficientFile);
      const token = getToken();
      const response = await fetch(`${API_BASE}/api/explain/efficientnetv2`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(typeof data.detail === "string" ? data.detail : "XAI heatmap generation failed.");
      }
      const explanation = data.explanation;
      if (data.status !== "success" || !explanation?.heatmap_overlay ||
          !explanation.predicted_class || typeof explanation.confidence !== "number") {
        throw new Error("Unexpected XAI API response.");
      }
      if (explanation.predicted_class !== efficientPrediction.predicted_class) {
        throw new Error("The explanation class differs from the displayed classification. Please classify the crop again.");
      }
      setXaiResult(explanation);
      // Save only after both the prediction and explanation have been generated.
      if (!result?.id) throw new Error("Heatmap generated, but the inspection must be saved first.");
      const cropImage = await fileToDataUrl(efficientFile);
      const savedResponse = await inspectionRequest(`/api/inspections/${result.id}/xai`, {
        method: "PATCH",
        body: JSON.stringify({
          prediction: efficientPrediction,
          explanation,
          cropped_image: cropImage,
        }),
      });
      const saved = await savedResponse.json();
      if (saved.status !== "success" || !saved.xai) {
        throw new Error("Unexpected XAI history save response.");
      }
      setXaiSaved(true);
      setResult(previous => previous?.id === result.id ? {
        ...previous, savedXai: saved.xai,
        detection: { ...(previous.detection || {}), efficientnetv2_xai: saved.xai },
      } : previous);
      setHistory(previous => previous.map(item => item.id === result.id ? {
        ...item, savedXai: saved.xai,
        detection: { ...(item.detection || {}), efficientnetv2_xai: saved.xai },
      } : item));
    } catch (error) {
      setXaiError(error.message || "Could not generate or save XAI heatmap.");
    } finally {
      setXaiBusy(false);
    }
  }

  async function calculateCalibration() {
    if (!canReview) return;
    if (!result?.segmentation?.geometry || calibrationBusy) return;
    const mm = Number(referenceMm);
    const pixels = Number(referencePixels);
    if (!referenceMm.trim() || !referencePixels.trim() ||
        !Number.isFinite(mm) || !Number.isFinite(pixels) ||
        mm <= 0 || pixels <= 0) {
      setCalibrationError("Enter positive, known reference lengths in millimeters and original-image pixels.");
      setCalibrationResult(null);
      return;
    }

    setCalibrationBusy(true);
    setCalibrationError("");
    setCalibrationResult(null);
    try {
      if (!result.id) throw new Error("Save the inspection before calibrating.");
      const response = await inspectionRequest(`/api/inspections/${result.id}/calibration`, {
        method: "PATCH",
        body: JSON.stringify({
          reference_length_mm: mm,
          reference_length_pixels: pixels,
        }),
      });
      const data = await response.json();
      if (data.status !== "success" || !data.calibration?.calibrated ||
          !data.calibration?.physical_measurements) {
        throw new Error("Unexpected calibration API response.");
      }
      setCalibrationResult({ inspectionId: result.id, data: data.calibration });
      setResult(previous => previous?.id === result.id ? { ...previous, calibration: data.calibration } : previous);
      setHistory(previous => previous.map(item => item.id === result.id ? {
        ...item,
        calibration: data.calibration,
        detection: { ...(item.detection || {}), calibration: data.calibration },
      } : item));
    } catch (error) {
      setCalibrationError(error.message || "Calibration failed.");
    } finally {
      setCalibrationBusy(false);
    }
  }

  async function analyze() {
    if (!canWrite) return;
    if (!selectedAsset || !selectedFile || !image) {
      alert("Select an asset and upload an image.");
      return;
    }

    const asset = assets.find(a => String(a.id) === selectedAsset);
    if (!asset) {
      setUploadError("Please select a valid infrastructure asset.");
      return;
    }

    setUploadBusy(true);
    setUploadError("");
    try {
      const upload = await imageAPI.upload(selectedFile);
      const qualityForm = new FormData();
      qualityForm.append("file", selectedFile);
      const qualityResponse = await fetch(`${API_BASE}/api/image-quality`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
    body: qualityForm,
});
      const qualityData = await qualityResponse.json();
      if (!qualityResponse.ok) {
        throw new Error(qualityData.detail || "Image quality assessment failed.");
      }
      const detectionForm = new FormData();
      detectionForm.append("file", selectedFile);
      const detectionResponse = await fetch(`${API_BASE}/api/detect-cracks`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
    body: detectionForm,
});
      const detectionData = await detectionResponse.json();
      if (!detectionResponse.ok) {
        throw new Error(typeof detectionData.detail === "string"
          ? detectionData.detail : "YOLO crack detection failed.");
      }
      if (!Array.isArray(detectionData.detections) ||
          !detectionData.image_width || !detectionData.image_height) {
        throw new Error("Unexpected response from the YOLO detection API.");
      }
      // Milestone 3: independent RDD2022 four-class YOLO11n detection.
      const multiclassForm = new FormData();
multiclassForm.append("file", selectedFile);

const multiclassResponse = await fetch(
    `${API_BASE}/api/detect/multiclass`,
    {
        method: "POST",
        headers: {
            Authorization: `Bearer ${getToken()}`
        },
        body: multiclassForm,
    }
);
      const multiclassData = await multiclassResponse.json();
      if (!multiclassResponse.ok) {
        throw new Error(typeof multiclassData.detail === "string"
          ? multiclassData.detail : "Multi-class damage detection failed.");
      }
      if (!Array.isArray(multiclassData.detections) ||
          !multiclassData.image_width || !multiclassData.image_height ||
          !multiclassData.class_counts) {
        throw new Error("Unexpected response from multi-class detection API.");
      }

      // U-Net pixel-level segmentation, including mask and overlay images.
      const segmentationForm = new FormData();
      segmentationForm.append("file", selectedFile);
      const segmentationResponse = await fetch(`${API_BASE}/api/segment-cracks`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
    body: segmentationForm,
});
      const segmentationData = await segmentationResponse.json();
      if (!segmentationResponse.ok) {
        throw new Error(typeof segmentationData.detail === "string"
          ? segmentationData.detail : "U-Net segmentation failed.");
      }
      if (typeof segmentationData.crack_percentage !== "number" ||
          !segmentationData.mask_image || !segmentationData.overlay_image) {
        throw new Error("Unexpected response from the U-Net segmentation API.");
      }

      // Assess preliminary visual inspection priority from YOLO and U-Net outputs.
      const severityResponse = await inspectionRequest("/api/severity/assess", {
        method: "POST",
        body: JSON.stringify({
          multiclass: multiclassData,
          segmentation: segmentationData,
        }),
      });
      const severityData = await severityResponse.json();
      if (severityData.status !== "success" ||
          !severityData.severity ||
          typeof severityData.severity.severity_score !== "number" ||
          !severityData.severity.severity_level) {
        throw new Error("Unexpected response from severity assessment API.");
      }

      // MobileNetV2 crack type classification (RGB preprocessing is handled by the model).
      const crackTypeForm = new FormData();
      crackTypeForm.append("file", selectedFile);
      const crackTypeResponse = await fetch(`${API_BASE}/api/classify-crack-type`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getToken()}` },
    body: crackTypeForm,
});
      const crackTypeData = await crackTypeResponse.json();
      if (!crackTypeResponse.ok) {
        throw new Error(typeof crackTypeData.detail === "string"
          ? crackTypeData.detail : "Crack type classification failed.");
      }
      if (!crackTypeData.predicted_class ||
          typeof crackTypeData.confidence !== "number" ||
          !crackTypeData.class_probabilities) {
        throw new Error("Unexpected response from the crack type classification API.");
      }

      // Persist the inspection before displaying a successful result.
      const savedResponse = await inspectionRequest("/api/inspections", {
        method: "POST",
        body: JSON.stringify({
          asset_id: Number(selectedAsset),
          image_filename: selectedFile.name,
          image_data: image,
          notes,
          quality_results: qualityData.quality_assessment,
          preprocessing_results: upload.preprocessing,
          // Store U-Net data within the existing JSON column; no database migration needed.
          yolo_results: { ...detectionData, unet: segmentationData, crack_type: crackTypeData, multiclass: multiclassData, severity: severityData.severity },
        }),
      });
      const saved = await savedResponse.json();
      const record = {
        ...mapInspection(saved),
        // Keep the new analysis visible even if the POST response omits nested results.
        detection: { ...detectionData, unet: segmentationData, crack_type: crackTypeData, multiclass: multiclassData, severity: severityData.severity },
        multiclass: multiclassData,
        segmentation: segmentationData,
        severity: severityData.severity,
        crackType: crackTypeData,
        image,
        uploadMessage: upload.message,
      };
      setEfficientFile(null);
      setEfficientPrediction(null);
      setEfficientError("");
      setXaiResult(null);
      setXaiError("");
      setXaiSaved(false);
      setEfficientPreview("");
      setReferenceMm("");
      setReferencePixels("");
      setCalibrationResult(null);
      setCalibrationError("");
      setResult(record);
      setHistory(previous => [record, ...previous]);
      setPage("results");
    } catch (error) {
      setUploadError(error.message || "Image upload failed.");
    } finally {
      setUploadBusy(false);
    }
  }

  function newInspection() {
    if (!canWrite) return;
    setEfficientFile(null);
    setEfficientPrediction(null);
    setEfficientPreview("");
    setXaiResult(null);
    setXaiError("");
    setXaiSaved(false);
    setReferenceMm("");
    setReferencePixels("");
    setCalibrationResult(null);
    setCalibrationError("");
    setSelectedAsset("");
    setImage("");
    setFileName("");
    setSelectedFile(null);
    setUploadError("");
    setNotes("");
    setPage("upload");
  }

  if (authChecking) {
    return <div className="login"><section className="login-form"><h2>Checking session...</h2></section></div>;
  }

  if (page === "login") {
    return (
      <div className="login">
        <section className="login-form">
          <div className="logo">⬡ InfraScan</div>
          <p className="eyebrow">INSPECTION WORKSPACE</p>
          <h1>See damage sooner.</h1>
          <p>AI-Powered Infrastructure Inspection for civil engineering.</p>
          <div className="notice">
            Secure login and registration powered by InfraScan FastAPI.
          </div>

          <div className="tabs">
            <button type="button" onClick={() => { setRegister(false); setAuthError(""); }}>Sign in</button>
            <button type="button" onClick={() => { setRegister(true); setAuthError(""); }}>Create account</button>
          </div>

          <form onSubmit={handleAuth}>
            {register && (<input
                            type="text"
                            required
                            placeholder="Full name"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                          />
            )}
            <label>Email address</label>
            <input
  type="email"
  required
  placeholder="you@company.com"
  value={email}
  onChange={(e) => setEmail(e.target.value)}
/>
            <label>Password</label>
            <input
  type="password"
  required
  minLength={register ? 8 : 1}
  placeholder="Enter your password"
  value={password}
  onChange={(e) => setPassword(e.target.value)}
/>
            {authError && <p role="alert" style={{ color: "#b42318" }}>{authError}</p>}
            <button className="primary" disabled={authBusy}>
              {authBusy ? "Please wait..." : register ? "Create account" : "Sign in"}
            </button>
          </form>
        </section>

        <section className="login-picture">
          <h1>Make every inspection more actionable.</h1>
          <p>Visual condition intelligence for safer infrastructure.</p>
        </section>
      </div>
    );
  }

  async function handleAuth(e) {
    e.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    try {
      if (register) {
        await authAPI.register({
          name: fullName.trim(),
          email: email.trim(),
          password,
        });
      }
      await authAPI.login(email.trim(), password);
      const profile = await authAPI.getMe();
      setUser(profile);
      setPassword("");
      setPage(profile.role === "maintenance_engineer" ? "maintenance" : profile.role === "civil_engineer" ? "history" : profile.role === "inspector" ? "assets" : "dashboard");
    } catch (error) {
      setAuthError(error.message || "Authentication failed.");
    } finally {
      setAuthBusy(false);
    }
  }


  return (
    <div className="app">
      <aside className="sidebar">
        <h2>⬡ InfraScan</h2>
        <small>CIVIL INTELLIGENCE</small>
        <p>WORKSPACE</p>
        <button onClick={() => setPage("dashboard")}>▦ Dashboard</button>
        <button onClick={() => setPage("assets")}>▤ Infrastructure Assets</button>
        {canWrite && <button onClick={newInspection}>▣ New Inspection</button>}
        <button onClick={() => setPage("map")}>⌖ Damage Map</button>
        <button onClick={() => setPage("history")}>◷ Inspection History</button>
        <button onClick={() => setPage("comparison")}>⇄ Historical Comparison</button>
        <button onClick={() => setPage("maintenance")}>⚑ Maintenance Prioritization</button>
        <button onClick={() => setPage("analytics")}>▥ Damage Analytics</button>
        <button onClick={() => { setPage("notifications"); refreshNotifications(); }}>🔔 Notifications {notificationData.unread_count > 0 ? `(${notificationData.unread_count})` : ""}</button>
        <button onClick={() => setPage("reports")}>▤ Inspection Reports</button>
        {user?.role === "admin" && <button onClick={() => setPage("users")}>♙ User Management</button>}
        <div className="sidebar-bottom">
          <p>{user?.name} ({ROLE_LABELS[user?.role] || user?.role})</p>
          <small>Assets and AI analysis use FastAPI; inspection history is saved in PostgreSQL.</small>
          <button onClick={logout}>Logout</button>
        </div>
      </aside>

      <main className="content">
        {page === "users" && user?.role === "admin" && <UserManagement user={user} />}
        {page === "dashboard" && <InspectionDashboard
          assets={assets} history={history} assetLoading={assetLoading} assetError={assetError}
          historyBusy={historyBusy} historyError={historyError} onOpen={viewInspection}
          onAssets={() => setPage("assets")} onNewInspection={canWrite ? newInspection : null} />}

        {page === "analytics" && <DamageAnalytics assets={assets} history={history} historyBusy={historyBusy} historyError={historyError} onOpen={viewInspection} />}

        {page === "notifications" && <NotificationCenter
          data={notificationData} busy={notificationBusy} error={notificationError}
          onRefresh={refreshNotifications} onRead={markNotificationRead} onReadAll={markNotificationsRead}
          onOpenInspection={id => { const item = history.find(row => Number(row.id) === Number(id)); if (item) viewInspection(item); else setNotificationError("Inspection not found in your history."); }} />}

        {page === "reports" && <InspectionReports history={history} historyBusy={historyBusy} historyError={historyError} />}

        {page === "assets" && <>
          <div className="heading">
            <div>
              <p className="eyebrow">OPERATIONS OVERVIEW</p>
              <h1>Infrastructure Assets</h1>
              <p>Monitor and organize infrastructure assets.</p>
            </div>
            {canWrite && <button className="primary" onClick={addAsset}>+ Add New Asset</button>}
          </div>

          <div className="notice">
            Assets are managed through FastAPI. Database persistence depends on your backend configuration.
          </div>

          {assetLoading && <p>Loading assets...</p>}
          {assetError && <p role="alert" style={{ color: "#b42318" }}>Backend error: {assetError}</p>}

          <div className="stats">
            <div className="card"><p>TOTAL ASSETS</p><h1>{assets.length}</h1></div>
            <div className="card"><p>ROADS</p><h1>{assets.filter(a => a.type === "Road").length}</h1></div>
            <div className="card"><p>BRIDGES</p><h1>{assets.filter(a => a.type === "Bridge").length}</h1></div>
            <div className="card"><p>BUILDINGS</p><h1>{assets.filter(a => a.type === "Building").length}</h1></div>
          </div>

          <div className="card">
            <div className="heading">
              <h2>Asset inventory</h2>
              <input placeholder="Search assets..." value={search}
                onChange={e => setSearch(e.target.value)} />
            </div>
            <div className="table-scroll">
              <table>
                <thead><tr>
                  <th>ID</th><th>Asset Name</th><th>Type</th>
                  <th>Location</th><th>Condition</th><th>Actions</th>
                </tr></thead>
                <tbody>
                  {assets.filter(a =>
                    (a.name + a.location).toLowerCase()
                      .includes(search.toLowerCase())
                  ).map(a => (
                    <tr key={a.id}>
                      <td>{a.id}</td><td>{a.name}</td><td>{a.type}</td>
                      <td>{a.location}</td>
                      <td><span className="status">{a.condition}</span></td>
                      <td>
                        {canWrite && <button onClick={() => editAsset(a)}>Edit</button>}
                        {canWrite && <button onClick={() => deleteAsset(a.id)}>Delete</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>}

        {page === "map" && <>
          <p className="eyebrow">INFRASTRUCTURE MAPPING</p>
          <h1>Infrastructure Damage Map</h1>
          <p>Markers represent saved asset coordinates, not verified positions of individual defects.</p>
          <div className="card">
            <div className="infra-map-layout">
              <AssetDamageMap assets={assets} onSelectAsset={setMapAssetId} />
              <div className="infra-map-details">
                <h2>Asset Details</h2>
                {(() => {
                  const selected = assets.find(a => a.id === mapAssetId);
                  if (!selected) return <p>Select a map marker to see its inspections.</p>;
                  const inspections = history.filter(item => Number(item.assetId) === Number(selected.id));
                  return <>
                    <h3>{selected.name}</h3>
                    <p><strong>Type:</strong> {selected.type}</p>
                    <p><strong>Location:</strong> {selected.location}</p>
                    <p><strong>Condition:</strong> {selected.condition}</p>
                    <p><strong>Inspections:</strong> {inspections.length}</p>
                    {historyBusy && <p>Loading inspections...</p>}
                    {historyError && <p role="alert">{historyError}</p>}
                    {!historyBusy && inspections.length === 0 && <p>No saved inspections for this asset.</p>}
                    {inspections.map(item => <div className="infra-map-inspection" key={item.id}>
                      <strong>Inspection #{item.id}</strong>
                      <p>{item.date} · Priority: {item.severity?.severity_level || "Not assessed"}</p>
                      <p>Damage: {Object.entries(item.multiclass?.class_counts || {}).filter(([, count]) => Number(count) > 0).map(([name, count]) => `${name} (${count})`).join(", ") || "None reported"}</p>
                      <button type="button" onClick={() => viewInspection(item)}>View Results</button>
                    </div>)}
                  </>;
                })()}
              </div>
            </div>
            <small>Locations are approximate landmark references. Visual priority is a preliminary, unvalidated heuristic—not a structural safety rating. Map tiles require internet access.</small>
          </div>
          {assets.some(a => a.latitude == null || a.longitude == null) && <p>Some assets have no coordinates and are not shown on the map.</p>}
        </>}

        {page === "upload" && <>
          <p className="eyebrow">FIELD INSPECTION</p>
          <h1>New Inspection</h1>
          <p>Upload an infrastructure image for inspection.</p>
          <div className="card upload">
            <h2>Inspection input</h2>
            <label>Infrastructure asset</label>
            <select value={selectedAsset}
              onChange={e => setSelectedAsset(e.target.value)}>
              <option value="">Select an asset</option>
              {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>

            <div className="dropzone">
              <h2>⇧</h2>
              <h3>Upload an infrastructure image</h3>
              <p>JPG, JPEG or PNG — Max 10 MB</p>
              <input type="file" accept="image/jpeg,image/png"
                onChange={uploadImage} />
            </div>

            {image && <div className="preview">
              <img src={image} alt="Uploaded surface" />
              <p>{fileName}</p>
              <button onClick={() => { setImage(""); setFileName(""); setSelectedFile(null); setUploadError(""); }}>
                Remove image
              </button>
            </div>}

            <label>Inspection notes (optional)</label>
            <textarea value={notes} onChange={e => setNotes(e.target.value)}
              placeholder="Enter inspection notes..." rows="4" />
            {uploadError && <p role="alert" style={{ color: "#b42318" }}>{uploadError}</p>}
            <button className="primary" onClick={analyze} disabled={uploadBusy}>
              {uploadBusy ? "Analyzing image..." : "Analyze Image"}
            </button>
          </div>
        </>}

        {page === "results" && result && <>
          <p className="eyebrow">INSPECTION ANALYSIS</p>
          <h1>Inspection Results</h1>
          <div className="notice">
            Image quality is measured by FastAPI. Crack detections below come from your trained
            YOLO11n ONNX model. Predictions require visual verification and do not determine structural severity.
          </div>

          {result.preprocessing && (
            <div className="notice">
              {result.uploadMessage || "Image uploaded and preprocessed successfully."}
              {" "}Processed size: {result.preprocessing.processed_width} × {result.preprocessing.processed_height} pixels.
              {" "}Normalized: {result.preprocessing.normalized ? "Yes" : "No"}.
            </div>
          )}
          {result.quality && (
            <section className="card quality-panel">
              <div className="quality-heading">
                <div>
                  <p className="eyebrow">REAL IMAGE MEASUREMENTS</p>
                  <h2>Advanced Image Quality Assessment</h2>
                </div>
                <span className={`quality-status ${result.quality.qc_status === "PASS" ? "quality-pass" : "quality-review"}`}>
                  {result.quality.qc_status}
                </span>
              </div>
              <div className="quality-metrics">
                <div><small>Sharpness (Laplacian variance)</small><strong>{result.quality.blur_score}</strong></div>
                <div><small>Brightness (grayscale mean)</small><strong>{result.quality.brightness}</strong></div>
                <div><small>Contrast (grayscale std. dev.)</small><strong>{result.quality.contrast}</strong></div>
                <div><small>Image Resolution</small><strong>{result.quality.width} × {result.quality.height}</strong></div>
              </div>
              <div className="quality-checks">
                {Object.entries(result.quality.checks).map(([name, passed]) => (
                  <span key={name} className={passed ? "check-pass" : "check-review"}>
                    {passed ? "✓" : "!"} {name.charAt(0).toUpperCase() + name.slice(1)}: {passed ? "PASS" : "REVIEW"}
                  </span>
                ))}
              </div>
              <p>{result.quality.issues.length
                ? `Review recommended for: ${result.quality.issues.join(", ")}. Consider capturing a clearer image.`
                : "All configured image quality checks passed."}</p>
              <small>Quality thresholds are initial heuristics, not a guarantee of model accuracy.</small>
            </section>
          )}
          <div className="stats">
            <div className="card"><p>ASSET</p><h3>{result.asset}</h3></div>
            <div className="card"><p>YOLO DETECTIONS</p><h1>{result.detection?.total_cracks ?? "—"}</h1></div>
            <div className="card"><p>VISUAL PRIORITY</p><h3>{result.severity?.severity_level || "Not assessed"}</h3></div>
            <div className="card"><p>DATE</p><h3>{result.date}</h3></div>
          </div>

          <div className="results-grid">
            <div className="card">
              <h2>Visual comparison</h2>
              <div className="comparison">
                <div><p>Original Image</p><img src={result.image} alt="Original infrastructure surface" /></div>
                <div>
                  <p>YOLO11n crack detections</p>
                  <div className="detected">
                    <img src={result.image} alt="Infrastructure surface with crack detection boxes" />
                    {(result.detection?.detections || []).map((detection, index) => {
                      const bbox = detection.bbox;
                      const imageWidth = result.detection.image_width;
                      const imageHeight = result.detection.image_height;
                      return (
                        <div
                          className="yolo-box"
                          key={index}
                          style={{
                            left: `${(bbox.x / imageWidth) * 100}%`,
                            top: `${(bbox.y / imageHeight) * 100}%`,
                            width: `${(bbox.width / imageWidth) * 100}%`,
                            height: `${(bbox.height / imageHeight) * 100}%`,
                          }}
                        >
                          <span className="yolo-label">
                            Crack {index + 1} · {(detection.confidence * 100).toFixed(1)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <small>Bounding boxes are actual model predictions, not confirmed structural defects.</small>
              {result.detection?.total_cracks === 0 && <p>No cracks detected above the configured confidence threshold.</p>}
            </div>
            <div className="card">
              <h2>YOLO crack detection details</h2>
              <p>Model: {result.detection?.model || "Not available"}</p>
              <p>Total predicted boxes: <strong>{result.detection?.total_cracks ?? "—"}</strong></p>
              {(result.detection?.detections || []).map((detection, index) => (
                <div className="detection-row" key={index}>
                  <strong>Crack {index + 1}</strong>
                  <span>{(detection.confidence * 100).toFixed(2)}% confidence</span>
                  <small>Box: x={detection.bbox.x}, y={detection.bbox.y}, width={detection.bbox.width}, height={detection.bbox.height} px</small>
                </div>
              ))}
              <small>Overlapping predictions may describe the same crack. Verify the boxes against the original image.</small>
            </div>
          </div>

          {result.multiclass && (
            <section className="card multiclass-panel">
              <p className="eyebrow">ROAD DAMAGE DETECTION</p>
              <h2>Multi-Class Surface Damage Detection</h2>
              <p>Model: {result.multiclass.model}</p>
              <p>Total predicted damage regions: <strong>{result.multiclass.total_detections}</strong></p>
              <div className="multiclass-counts">
                {Object.entries(result.multiclass.class_counts || {}).map(([name, count]) => (
                  <div className="multiclass-count" key={name}>
                    <span className={`damage-dot damage-${name.toLowerCase()}`} />
                    <span>{name}</span>
                    <strong>{count}</strong>
                  </div>
                ))}
              </div>
              <div className="multiclass-layout">
                <div>
                  <h3>Detected damage regions</h3>
                  <div className="multiclass-image">
                    <img src={result.image} alt="Infrastructure surface with multi-class damage boxes" />
                    {(result.multiclass.detections || []).map((detection, index) => {
                      const box = detection.bbox;
                      const iw = result.multiclass.image_width;
                      const ih = result.multiclass.image_height;
                      return (
                        <div
                          key={index}
                          className={`multiclass-box damage-${detection.class.toLowerCase()}`}
                          style={{
                            left: `${box.x / iw * 100}%`,
                            top: `${box.y / ih * 100}%`,
                            width: `${box.width / iw * 100}%`,
                            height: `${box.height / ih * 100}%`,
                          }}
                        >
                          <span className="multiclass-label">
                            {detection.class} · {(detection.confidence * 100).toFixed(1)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <h3>Detection details</h3>
                  {(result.multiclass.detections || []).length === 0 &&
                    <p>No damage regions detected above the confidence threshold.</p>}
                  {(result.multiclass.detections || []).map((detection, index) => (
                    <div className="detection-row" key={index}>
                      <strong>{detection.class}</strong>
                      <span>{(detection.confidence * 100).toFixed(2)}% confidence</span>
                      <small>Box: x={detection.bbox.x}, y={detection.bbox.y}, width={detection.bbox.width}, height={detection.bbox.height} px</small>
                    </div>
                  ))}
                </div>
              </div>
              <small>Model predictions are preliminary. Verify all damage types and bounding boxes visually; these detections do not establish structural severity.</small>
            </section>
          )}

          {result.severity && (
            <section className="card" aria-label="Damage severity assessment">
              <p className="eyebrow">DAMAGE ASSESSMENT</p>
              <h2>Preliminary Visual Inspection Priority</h2>
              <div className="stats">
                <div className="card">
                  <p>PRIORITY LEVEL</p>
                  <h2>{result.severity.severity_level}</h2>
                </div>
                <div className="card">
                  <p>HEURISTIC PRIORITY SCORE</p>
                  <h2>{Number(result.severity.severity_score).toFixed(2)} / 100</h2>
                </div>
                <div className="card">
                  <p>CRACK COVERAGE</p>
                  <h2>{Number(result.severity.crack_coverage_percentage).toFixed(2)}%</h2>
                </div>
              </div>
              <h3>Score breakdown</h3>
              <div className="quality-metrics">
                {Object.entries(result.severity.score_breakdown || {}).map(([key, value]) => (
                  <div key={key}>
                    <small>{key.replaceAll("_", " ")}</small>
                    <strong>{Number(value).toFixed(2)}</strong>
                  </div>
                ))}
              </div>
              <p><strong>Recommendation:</strong> {result.severity.recommendation}</p>
              <small>Rule-based, unvalidated visual inspection priority only. This is not a structural safety rating. Physical crack dimensions require calibration; obtain professional verification.</small>
            </section>
          )}

          {result.crackType && (
            <section className="card">
              <p className="eyebrow">MOBILENETV2 CLASSIFICATION</p>
              <h2>Crack Type Classification</h2>
              <p>Predicted crack type: <strong>{result.crackType.predicted_class}</strong></p>
              <p>Model confidence: <strong>{(Number(result.crackType.confidence) * 100).toFixed(2)}%</strong></p>
              <div className="quality-metrics">
                {Object.entries(result.crackType.class_probabilities || {}).map(([name, probability]) => (
                  <div key={name}>
                    <small>{name}</small>
                    <strong>{(Number(probability) * 100).toFixed(2)}%</strong>
                    <div style={{ height: 8, background: "#e5e7eb", borderRadius: 8, overflow: "hidden", marginTop: 8 }}>
                      <div style={{ width: `${Math.max(0, Math.min(100, Number(probability) * 100))}%`, height: "100%", background: name === result.crackType.predicted_class ? "#168b80" : "#94a3b8" }} />
                    </div>
                  </div>
                ))}
              </div>
              <small>The model selects among three trained crack types; it does not verify crack presence or structural severity. Confirm predictions visually.</small>
            </section>
          )}

          <section className="card">
            <p className="eyebrow">AI CLASSIFICATION</p>
            <h2>Advanced Crack Type Classification</h2>
            <p>Upload a tightly cropped crack region to classify it as Alligator, Longitudinal, or Transverse.</p>
            <p><small>This model is trained on cropped regions, not full road scenes. It does not classify potholes or determine severity.</small></p>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={!canReview}
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                if (file && (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)) {
                  setEfficientFile(null);
                  setEfficientPreview("");
                  setEfficientPrediction(null);
                  setXaiResult(null);
                  setXaiError("");
                  setEfficientError("Choose a JPG, PNG, or WebP image up to 10 MB.");
                  return;
                }
                setEfficientFile(file);
                setEfficientPreview(file ? URL.createObjectURL(file) : "");
                setEfficientPrediction(null);
                setEfficientError("");
                setXaiResult(null);
                setXaiError("");
                setXaiSaved(false);
              }}
            />
            <button className="primary" type="button" onClick={classifyEfficientNetV2}
              disabled={!canReview || !efficientFile || efficientBusy}>
              {efficientBusy ? "Classifying..." : "Classify Cropped Crack"}
            </button>
            {efficientError && <p role="alert" style={{ color: "#b42318" }}>{efficientError}</p>}
            {efficientPrediction && (
              <div style={{ marginTop: 16 }}>
                <p>Predicted crack type: <strong>{efficientPrediction.predicted_class}</strong></p>
                <p>Confidence: <strong>{(efficientPrediction.confidence * 100).toFixed(2)}%</strong></p>
                <div className="quality-metrics">
                  {Object.entries(efficientPrediction.class_probabilities).map(([name, probability]) => (
                    <div key={name}>
                      <small>{name}</small>
                      <strong>{(Number(probability) * 100).toFixed(2)}%</strong>
                      <div style={{ height: 8, background: "#e5e7eb", borderRadius: 8, overflow: "hidden", marginTop: 8 }}>
                        <div style={{ width: `${Math.max(0, Math.min(100, Number(probability) * 100))}%`, height: "100%", background: name === efficientPrediction.predicted_class ? "#168b80" : "#94a3b8" }} />
                      </div>
                    </div>
                  ))}
                </div>
                <small>Prediction is for the selected crop only. Verify visually. {xaiSaved ? "Saved with the XAI explanation in inspection history." : "Generate the XAI heatmap to save this prediction in inspection history."}</small>
              </div>
            )}
            {efficientPrediction && (
              <div style={{ marginTop: 18 }}>
                <button type="button" className="primary" onClick={generateXaiHeatmap}
                  disabled={!canReview || !efficientFile || xaiBusy || efficientBusy}>
                  {xaiBusy ? "Generating XAI Heatmap..." : "Generate XAI Heatmap"}
                </button>
                {xaiError && <p role="alert" style={{ color: "#b42318" }}>{xaiError}</p>}
                {xaiResult && (
                  <div style={{ marginTop: 16 }}>
                    <h3>Explainable AI · Occlusion Sensitivity</h3>
                    <p>Explained class: <strong>{xaiResult.predicted_class}</strong></p>
                    <p>Model confidence: <strong>{(xaiResult.confidence * 100).toFixed(2)}%</strong></p>
                    <p>Maximum confidence drop: <strong>{(xaiResult.maximum_confidence_drop * 100).toFixed(2)} percentage points</strong></p>
                    <p>Occlusion grid: <strong>{xaiResult.grid_size} × {xaiResult.grid_size}</strong></p>
                    <div className="comparison" style={{ marginTop: 12 }}>
                      <div>
                        <p>Original cropped crack image</p>
                        {efficientPreview && <img src={efficientPreview} alt="Original cropped crack region" style={{ width: "100%", height: "auto" }} />}
                      </div>
                      <div>
                        <p>XAI sensitivity overlay</p>
                        <img src={xaiResult.heatmap_overlay} alt="Red occlusion sensitivity overlay on the cropped crack image" style={{ width: "100%", height: "auto" }} />
                      </div>
                    </div>
                    <small>{xaiResult.note || "Red highlights mark image regions whose occlusion reduced the predicted class probability. Not verified crack localization or structural severity."}</small>
                    <p><small>{xaiSaved ? "Saved in PostgreSQL inspection history. Reopen this inspection to view the stored explanation." : "XAI explanation has not been saved yet."}</small></p>
                  </div>
                )}
              </div>
            )}
          </section>

          {result.segmentation && (
            <section className="card">
              <h2>U-Net Crack Segmentation</h2>
              <p>Model: {result.segmentation.model || "U-Net ONNX"}</p>
              <div className="stats">
                <div className="card">
                  <p>PREDICTED CRACK COVERAGE</p>
                  <h1>{result.segmentation.crack_percentage}%</h1>
                </div>
                <div className="card">
                  <p>PREDICTED CRACK PIXELS</p>
                  <h1>{Number(result.segmentation.crack_pixels).toLocaleString()}</h1>
                </div>
                <div className="card">
                  <p>SEGMENTATION THRESHOLD</p>
                  <h1>{result.segmentation.threshold}</h1>
                </div>
              </div>
              {result.segmentation.geometry && (
                <div className="card" style={{ marginTop: "16px" }}>
                  <h3>Crack Geometry Measurements</h3>
                  <div className="stats">
                    <div className="card">
                      <p>CRACK AREA</p>
                      <h3>{Number(result.segmentation.geometry.crack_area_pixels).toLocaleString()} px²</h3>
                    </div>
                    <div className="card">
                      <p>ESTIMATED LENGTH</p>
                      <h3>{Number(result.segmentation.geometry.crack_length_pixels).toLocaleString()} px</h3>
                    </div>
                    <div className="card">
                      <p>AVERAGE WIDTH</p>
                      <h3>{Number(result.segmentation.geometry.average_width_pixels).toLocaleString()} px</h3>
                    </div>
                    <div className="card">
                      <p>MAXIMUM WIDTH</p>
                      <h3>{Number(result.segmentation.geometry.maximum_width_pixels).toLocaleString()} px</h3>
                    </div>
                    <div className="card">
                      <p>CRACK COVERAGE</p>
                      <h3>{Number(result.segmentation.geometry.crack_coverage_percentage).toLocaleString()}%</h3>
                    </div>
                  </div>
                  <small>Approximate pixel-based measurements from the predicted U-Net mask. Length can be overestimated at branches; physical units require calibration.</small>
                  <div className="card" style={{ marginTop: 16 }}>
                    <p className="eyebrow">GEOMETRY CALIBRATION</p>
                    <h3>Physical Crack Measurements (Optional)</h3>
                    <p>Enter the actual length of a reference visible on the same surface and its distance in pixels, measured in the original image coordinate system.</p>
                    <div className="quality-metrics">
                      <div>
                        <label htmlFor="calibration-mm">Known reference length (mm)</label>
                        <input id="calibration-mm" type="number" min="0" step="any"
                          placeholder="e.g. 100" value={referenceMm}
                          onChange={e => {
                            setReferenceMm(e.target.value);
                            setCalibrationResult(null);
                            setCalibrationError("");
                          }} />
                      </div>
                      <div>
                        <label htmlFor="calibration-pixels">Reference distance (original-image pixels)</label>
                        <input id="calibration-pixels" type="number" min="0" step="any"
                          placeholder="e.g. 200" value={referencePixels}
                          onChange={e => {
                            setReferencePixels(e.target.value);
                            setCalibrationResult(null);
                            setCalibrationError("");
                          }} />
                      </div>
                    </div>
                    <button type="button" className="primary" onClick={calculateCalibration}
                      disabled={!canReview || calibrationBusy}>
                      {calibrationBusy ? "Calculating..." : "Calculate Physical Measurements"}
                    </button>
                    {calibrationError && <p role="alert" style={{ color: "#b42318" }}>{calibrationError}</p>}
                    {calibrationResult?.inspectionId === result.id && (
                      <div style={{ marginTop: 16 }}>
                        <p><strong>Scale:</strong> {calibrationResult.data.scale_mm_per_pixel} mm/pixel</p>
                        <div className="stats">
                          <div className="card"><p>ESTIMATED LENGTH</p><h3>{calibrationResult.data.physical_measurements.crack_length_mm} mm</h3></div>
                          <div className="card"><p>AVERAGE WIDTH</p><h3>{calibrationResult.data.physical_measurements.average_width_mm} mm</h3></div>
                          <div className="card"><p>MAXIMUM WIDTH</p><h3>{calibrationResult.data.physical_measurements.maximum_width_mm} mm</h3></div>
                          <div className="card"><p>CRACK AREA</p><h3>{calibrationResult.data.physical_measurements.crack_area_mm2} mm²</h3></div>
                        </div>
                        <small>{calibrationResult.data.message}</small>
                        <p><small>Saved in PostgreSQL inspection history. Reopen this inspection to view the stored calibration.</small></p>
                      </div>
                    )}
                    {!calibrationResult && !calibrationError && (
                      <p><small>Without a verified reference, physical measurements are unavailable; pixel measurements above remain valid model outputs. Do not use example values as real measurements.</small></p>
                    )}
                    <p><small>Use a coplanar reference and near-perpendicular photograph. Perspective, lens distortion, mask errors and branched cracks can affect measurements.</small></p>
                  </div>
                </div>
              )}
              <div className="comparison">
                <div>
                  <p>Binary Crack Mask</p>
                  <img src={result.segmentation.mask_image} alt="U-Net predicted binary crack mask" style={{ width: "100%", height: "auto" }} />
                </div>
                <div>
                  <p>Crack Overlay</p>
                  <img src={result.segmentation.overlay_image} alt="U-Net red crack overlay" style={{ width: "100%", height: "auto" }} />
                </div>
              </div>
              <small>Crack coverage is a model estimate, not a structural severity assessment. Verify the mask visually.</small>
            </section>
          )}

          <div className="card">
            <h2>Maintenance recommendation</h2>
            <p>{result.severity?.recommendation ||
              "Schedule a qualified field inspection and capture close-range images before selecting any repair method."}</p>
            <p>AI predictions are preliminary and require professional review before maintenance decisions.</p>
            <button onClick={() => window.print()}>Print Report</button>
            {canWrite && <button className="primary" onClick={newInspection}>New Inspection</button>}
          </div>
        </>}

        {page === "maintenance" && <MaintenancePrioritization assets={assets} history={history} historyBusy={historyBusy} historyError={historyError} onOpen={viewInspection} />}

        {page === "comparison" && <HistoricalComparison assets={assets} history={history} historyBusy={historyBusy} historyError={historyError} onOpen={viewInspection} />}

        {page === "history" && <>
          <h1>Inspection History</h1>
          <p>Saved inspections from your PostgreSQL database.</p>
          <div className="card">
            {historyBusy && <p>Loading saved inspections...</p>}
            {historyError && <p role="alert" style={{ color: "#b42318" }}>{historyError}</p>}
            {!historyBusy && !historyError && history.length === 0 && <p>No saved inspections yet.</p>}
            {history.map(item => (
              <div className="history-row" key={item.id}>
                <span>{item.asset} — {item.date}</span>
                <button onClick={() => viewInspection(item)}>View Results</button>
              </div>
            ))}
          </div>
        </>}
      </main>
    </div>
  );
}

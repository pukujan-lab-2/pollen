// Only public, stable copy belongs in search results and unfurls. No live state,
// prompts, journal entries or viewer-supplied text enter this template.
const pages={
  '/':{
    title:'Test an LLM in a Live 3D Greenhouse | Pollen',
    heading:'Can an LLM keep a greenhouse alive?',
    description:'Test an LLM by giving Pip a greenhouse emergency. Watch the robot choose tools and gather supplies, then try a JEPA prediction model in the forklift lab.',
    story:'A pipe is leaking. Can Pip’s language model figure out which tool will save the plants? Start a new experiment when the lab is free, or follow the repair already underway. Everyone watches the same robot at work.',
    image:'greenhouse',alt:'Pip, a small white robot, beside three rows of plants in the Pollen greenhouse.',
    link:'Explore the JEPA forklift simulation',other:'/forklift'
  },
  '/forklift':{
    title:'Test a JEPA Prediction Model in a 3D Forklift Lab | Pollen',
    heading:'Can JEPA predict which forklift route will work?',
    description:'Test a JEPA prediction model in a 3D warehouse. Move a box into the aisle and compare predicted clearance with the forklift’s measured path across ten trials.',
    story:'Drag an orange box into the forklift’s path. Your browser tests ten routes while an inspector crosses the aisle. Small JEPA models trained in this simulation estimate box clearance, fork alignment and the inspector’s next steps. Open Trial report to compare predictions with what happened.',
    image:'forklift-trials',alt:'Pollen’s forklift camera shows three fallen boxes and a trial report comparing JEPA’s predicted clearance with the simulator’s measurement.',
    link:'Test an LLM in Pip’s greenhouse',other:'/'
  }
};
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const html=(strings,...values)=>strings.reduce((result,part,i)=>result+escape(String(values[i-1]))+part);
export const previews=new Map(Object.values(pages).map(({image})=>['/previews/'+image+'.png',image+'.png']));
// Keep previously shared cards valid when the public preview changes.
previews.set('/previews/forklift.png','forklift-trials.png');
export const robots=origin=>'User-agent: *\nAllow: /\n\nSitemap: '+origin+'/sitemap.xml\n';
export const sitemap=origin=>'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
  Object.keys(pages).map(path=>html`  <url><loc>${origin+path}</loc></url>`).join('\n')+'\n</urlset>\n';

export function pageHTML(template,path,origin){
  const p=pages[path],url=origin+path,image=origin+'/previews/'+p.image+'.png';
  const site={'@type':'WebSite','@id':origin+'/#site',name:'Pollen',url:origin+'/'};
  const schema={'@context':'https://schema.org','@graph':[site,{
    '@type':'WebPage','@id':url+'#page',url,name:p.title,description:p.description,inLanguage:'en',
    isPartOf:{'@id':site['@id']},primaryImageOfPage:{'@type':'ImageObject',url:image,width:1200,height:630,caption:p.alt},
    mainEntity:{'@type':'WebApplication',name:p.heading,url,description:p.description,image,
      applicationCategory:'EducationalApplication',operatingSystem:'Any',browserRequirements:'JavaScript and WebGL'}
  }]};
  const head=html`<title>${p.title}</title>
<meta name="description" content="${p.description}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#071526">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Pollen">
<meta property="og:title" content="${p.title}">
<meta property="og:description" content="${p.description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${p.alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${p.title}">
<meta name="twitter:description" content="${p.description}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${p.alt}">`+
    '\n<script type="application/ld+json">'+JSON.stringify(schema).replaceAll('<','\\u003c')+'</script>';
  const intro=html`<h1>${p.heading}</h1>
    <p>${p.story}</p>
    <a href="${p.other}">${p.link}</a>`;
  return template.replace('<!-- page metadata -->',()=>head).replace('<!-- introduction -->',()=>intro);
}

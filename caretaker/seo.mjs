// Only public, stable copy belongs in search results and unfurls. No live state,
// prompts, journal entries or viewer-supplied text enter this template.
const pages={
  '/':{
    title:'Pollen | Live AI Greenhouse Simulation',
    heading:'Pip’s live AI greenhouse',
    description:'Give Pip a greenhouse problem and watch the AI robot diagnose it, gather supplies and build a tool in a shared 3D simulation.',
    story:'A pipe is leaking. Can Pip figure out which tool will save the plants? Start a new experiment when the lab is free, or follow the repair already underway. Everyone watches the same robot at work.',
    image:'greenhouse',alt:'Pip, a small white robot, beside three rows of plants in the Pollen greenhouse.',
    link:'Explore the JEPA forklift simulation',other:'/forklift'
  },
  '/forklift':{
    title:'JEPA Forklift Simulator | Pollen Robotics Lab',
    heading:'Can JEPA predict a forklift pickup?',
    description:'Compare a JEPA world model’s prediction with a simulated forklift pickup. Try three shelf setups and see how braking, steering and lifting affect the result.',
    story:'The blue forklift shows where the model expects the forks to stop. The yellow forklift tests the move in a physics simulation. Choose a shelf and run a pickup to see whether the forks line up with the box.',
    image:'forklift',alt:'The blue forklift shows the JEPA prediction beside a yellow forklift trying the pickup on the same shelf.',
    link:'Visit Pip’s live greenhouse',other:'/'
  }
};
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const html=(strings,...values)=>strings.reduce((result,part,i)=>result+escape(String(values[i-1]))+part);
export const previews=new Map(Object.values(pages).map(({image})=>['/previews/'+image+'.png',image+'.png']));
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

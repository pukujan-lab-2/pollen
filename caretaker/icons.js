import {createElement,CircleDot,Undo2,Shuffle,Eye,Video,LayoutGrid,RotateCcw,Move,Compass,Tag,ScanLine,Play,Map as MapIcon,Bot,NotebookTabs,CircleHelp,Focus,Plus,Minus,Boxes,ArrowRight,X,ArrowUpRight,Moon,FileChartColumn,Sprout,LoaderCircle,ChevronUp,Menu,Wrench,Volume2,VolumeX} from 'lucide';

const icons={shuffle:Shuffle,ball:CircleDot,undo:Undo2,eye:Eye,video:Video,grid:LayoutGrid,reset:RotateCcw,move:Move,tour:Compass,tag:Tag,optics:ScanLine,play:Play,map:MapIcon,bot:Bot,notebook:NotebookTabs,help:CircleHelp,center:Focus,plus:Plus,minus:Minus,parts:Boxes,start:ArrowRight,arrow:ArrowUpRight,x:X,moon:Moon,report:FileChartColumn,plant:Sprout,loading:LoaderCircle,up:ChevronUp,menu:Menu,wrench:Wrench,volume:Volume2,muted:VolumeX};
export const icon=(name,size=18)=>createElement(icons[name],{width:size,height:size,'stroke-width':1.9,'aria-hidden':'true'});
export function mountIcons(){
  document.querySelectorAll('[data-icon]').forEach(e=>e.replaceWith(icon(e.dataset.icon)));
  document.getElementById('mark').innerHTML=Array.from({length:6},(_,i)=>`<path transform="rotate(${i*60},25,25)" fill="${['#85ffe0','#48eeb8','#56ffdb','#3cdbbf','#53edcc','#bcffdf'][i]}" d="M24 18C20 16 16 12 17 7Q18 2 24 2C30 2 33 8 29 14L26 18Q25 19 24 18Z"/>`).join('')+'<circle cx="25" cy="25" r="4" fill="white"/>';
}

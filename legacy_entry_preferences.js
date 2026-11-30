/* Independent old-CareMate entry preferences. CMU uses a different theme key. */
(() => {
  if (window.top !== window.self) { document.documentElement.replaceChildren(); return; }
  document.documentElement.classList.add('top-window');
  const root = document.documentElement;
  let timer;
  function paint(theme) {
    const dark=theme==='dark';root.classList.toggle('dark',dark);
    const button=document.getElementById('entryThemeToggle');
    if(button){button.textContent=dark?'☀':'☾';button.setAttribute('aria-label',dark?'ライトモードへ切り替える':'ダークモードへ切り替える');}
    document.querySelector('meta[name="theme-color"]').content=dark?'#050505':'#08aeb8';
  }
  let saved='light';try{saved=localStorage.getItem('theme')||'light';}catch{}
  paint(saved);
  document.addEventListener('DOMContentLoaded',()=>{
    paint(saved);
    document.getElementById('entryThemeToggle').onclick=()=>{
      root.classList.add('theme-changing');const theme=root.classList.contains('dark')?'light':'dark';paint(theme);
      try{localStorage.setItem('theme',theme);}catch{}
      clearTimeout(timer);timer=setTimeout(()=>root.classList.remove('theme-changing'),320);
    };
  });
  window.addEventListener('storage',event=>{if(event.key==='theme')paint(event.newValue);});
  for(const event of ['gesturestart','gesturechange','gestureend'])document.addEventListener(event,e=>e.preventDefault(),{passive:false});
  document.addEventListener('touchmove',event=>{if(event.touches.length>1)event.preventDefault();},{passive:false});
})();

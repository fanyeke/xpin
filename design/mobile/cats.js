'use strict';

// These two closed outlines are the shared black and white shapes of the chosen mark.
const companion = (() => {
  const canvas = document.querySelector('#catsMark');
  const ctx = canvas.getContext('2d');
  const half = 3.2;
  const outer = [
    [-281,-128],[-267,-219,-250,-298,-202,-300],[-172,-301,-133,-266,-89,-224],
    [-31,-233,28,-234,86,-225],[125,-265,163,-300,194,-300],[247,-299,261,-222,277,-126],
    [342,-4,348,133,292,229],[229,321,96,303,0,303],[-46,303,-87,304,-125,300],
    [-242,295,-335,210,-332,60],[-331,-16,-312,-75,-281,-128],
  ];
  const inner = [
    [-109,124],[-96,76,-82,10,-51,11],[-31,10,-2,37,24,63],[67,55,106,54,146,62],
    [169,36,197,0,221,0],[260,0,275,78,281,114],[298,167,302,205,292,229],
    [279,299,202,354,91,355],[16,356,-87,344,-125,300],[-145,272,-153,222,-144,198],
    [-139,171,-128,149,-109,124],
  ];
  const mix = (a,b,p) => a+(b-a)*p;
  const ramp = (t,a,b) => {
    const p = Math.max(0, Math.min(1,(t-a)/(b-a)));
    return p*p*(3-2*p);
  };
  const pulse = (t,start,peak,end) => ramp(t,start,peak)-ramp(t,peak,end);
  const blink = (t,at) => ramp(t,at-.092,at-.012)-ramp(t,at+.04,at+.156);
  let ink, paper;

  function cat(small, x, y, tilt, glance, gaze, shut, left, right, listen = 0, side = 1) {
    ctx.save();
    const px = small ? 74 : 0, py = small ? 175 : 0;
    ctx.translate(px+x,py+y);
    ctx.rotate(tilt);
    ctx.translate(-px,-py);
    ctx.fillStyle = small ? paper : ink;
    const shape = small ? inner : outer;
    ctx.beginPath();
    ctx.moveTo(...shape[0]);
    for (let i=1;i<shape.length;i++) {
      const p = shape[i];
      if (i>5 || i===3) { ctx.bezierCurveTo(...p); continue; }
      const sign = i<3 ? -1 : 1;
      const flick = i<3 ? left : right;
      const reach = side === sign ? listen : 0;
      if (i===1 || i===4) {
        ctx.bezierCurveTo(p[0]+4*sign*reach,p[1]-6*reach,
          p[2]+sign*(10*flick+20*reach),p[3]+20*flick-27*reach,
          p[4]+sign*(14*flick+23*reach),p[5]+23*flick-29*reach);
      } else {
        ctx.bezierCurveTo(p[0]+sign*(10*flick+26*reach),p[1]+23*flick-31*reach,
          p[2]+sign*9*reach,p[3]+10*flick-7*reach,p[4],p[5]);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle=small ? ink : paper;
    const radius=small ? 25.8 : 28;
    const h=mix(radius,4,shut), k=shut*6, a=radius*(1-.06*shut), d=.552*h;
    for (let dir=-1;dir<=1;dir+=2) {
      ctx.save();
      ctx.translate((small?75.5:-53)+dir*(small?75.7:84.9)+glance,(small?175:-56)+gaze);
      ctx.beginPath();
      ctx.moveTo(-a,0);
      ctx.bezierCurveTo(-a,-d-k,-a*.552,-h-k,0,-h-k);
      ctx.bezierCurveTo(a*.552,-h-k,a,-d-k,a,0);
      ctx.bezierCurveTo(a,d,a*.552,h-k,0,h-k);
      ctx.bezierCurveTo(-a*.552,h-k,-a,d,-a,0);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  const heights=[84,180,124], diagonal=[126,164,105], lines=[172,172,114];
  function strokes(t,rest) {
    const sound=ramp(t,.3,.53)-ramp(t,4.14,4.44);
    const slope=ramp(t,4.19,4.57), note=ramp(t,4.67,5.05);
    const settle=ramp(t,4.11,4.54), reset=ramp(t,6.015,6.4);
    ctx.save();
    ctx.translate(540,-29);
    ctx.rotate(Math.PI/4*(slope+note)*(1-reset));
    ctx.lineWidth=21;
    ctx.lineCap='round';
    ctx.strokeStyle=ink;
    ctx.globalAlpha=1-rest;
    for (let i=0;i<3;i++) {
      const s=t-i*.077;
      const wave=.54+.23*Math.sin(s*13.1+.37*i)+.125*Math.sin(s*19.3+2.3*i)+.10*Math.sin(s*7.22+1.4*i);
      const release=1-.83*pulse(s,1.43,1.61,1.83)-.61*pulse(s,3.22,3.38,3.68);
      const live=24+sound*(heights[i]-24)*mix(1,wave*release,ramp(t,.58,.83));
      const length=mix(mix(mix(live,diagonal[i],settle),lines[i],note),24,reset);
      const offset=i===2 ? 29*note*(1-reset) : 0;
      const x=(i-1)*mix(46,48,note*(1-reset));
      ctx.beginPath();ctx.moveTo(x,offset-length/2);ctx.lineTo(x,offset+length/2);ctx.stroke();
    }
    ctx.restore();
  }

  function draw(t,rest=0) {
    ctx.resetTransform();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.setTransform(.6,0,0,.6,252+78*rest,252);
    const u=t%half, side=t>=half?-1:1;
    const active=1-rest;
    const q=u-(side<0?.31:0);
    const ear=active*(ramp(q,.32,.48)-ramp(q,.61,.99)-.16*pulse(q,.98,1.076,1.23));
    const attend=active*(ramp(q,.417,.731)-ramp(q,.852,1.303));
    const glance=active*pulse(u,.25,.68,1.33),peep=active*pulse(u,.47,.88,1.41);
    const look=active*ramp(u,1.255,1.73),shift=ramp(u,1.65,2.57),r=mix(side*(1-2*shift),1,rest);
    const bob=active*pulse(u,1.35,1.96,2.55),up=active*pulse(u,1.6,2.32,2.92),land=active*pulse(u,2.48,2.7,3.07);
    cat(false,0,3*glance+29*bob-8*land-9*attend+16*rest,
      side*(.015*glance-.031*bob+.01*land+.046*attend),
      53*(1-r)+side*(glance*30+19*look*(1-shift)-13*up+10*attend),
      4*glance+6*bob-9*up-8*attend,Math.max(rest,blink(u,.54)+blink(u,1.97)),
      active*pulse(u,.13,.26,.41)+rest,active*.8*pulse(u,2.37,2.5,2.71)+rest,ear,side);
    cat(true,74*(r-1)-12*side*peep,-10*peep+87*bob-18*up+7*land+22*rest,
      side*(-.07*peep+.04*bob-.06*up+.022*land),
      -21*side*peep-24*side*pulse(u,1.33,1.69,2.55),-6*peep-14*bob,
      Math.max(rest,blink(u,1.075)+blink(u,1.665)),active*.57*pulse(u,2.29,2.4,2.63)+rest,active*pulse(u,.81,.92,1.14)+rest);
    strokes(t,rest);
  }
  function colors() {
    const style=getComputedStyle(canvas);
    ink=style.color;
    paper=style.getPropertyValue('--page').trim();
  }
  return {draw,colors};
})();

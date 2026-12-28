import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-auth-backdrop',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="backdrop" aria-hidden="true">
      <div class="rayos"></div>
      <div class="faja"></div>
      <div class="luz"></div>
      <div class="luz2"></div>
      <div class="veta"></div>
      <div class="arco"></div>
      <div class="entramado"></div>
      <div class="brillo"></div>
      <div class="brillo2"></div>
      <div class="lineas"></div>
      <div class="marca-agua">Imperial</div>
      <div class="polvo"></div>
      <div class="grano"></div>
      <div class="vineta"></div>
      <div class="marco-oro"><i></i><i></i><i></i><i></i></div>
    </div>
  `,
  styles: [`
    :host { display: block; position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    .backdrop { position: absolute; inset: 0; overflow: hidden; }
    .rayos { position: absolute; left: 50%; top: 50%; width: 1400px; height: 1400px; margin: -700px 0 0 -700px; background: repeating-conic-gradient(from 0deg at 50% 50%, rgba(201,163,90,.14) 0deg 2deg, transparent 2deg 14deg); -webkit-mask-image: radial-gradient(circle, transparent 26%, rgba(0,0,0,.85) 42%, transparent 72%); mask-image: radial-gradient(circle, transparent 26%, rgba(0,0,0,.85) 42%, transparent 72%); opacity: .75; animation: girar 90s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }
    .faja { position: absolute; left: 0; top: 0; bottom: 0; width: 90px; opacity: .35; background: repeating-linear-gradient(125deg, rgba(201,163,90,.35) 0 6px, transparent 6px 16px); -webkit-mask-image: linear-gradient(90deg, rgba(0,0,0,.7), transparent); mask-image: linear-gradient(90deg, rgba(0,0,0,.7), transparent); }
    .luz { position: absolute; width: 900px; height: 900px; left: 52%; top: -30%; border-radius: 50%; background: radial-gradient(circle, rgba(201,163,90,.24) 0%, rgba(201,163,90,.08) 38%, transparent 68%); filter: blur(2px); }
    .luz2 { position: absolute; width: 700px; height: 700px; left: -18%; bottom: -30%; border-radius: 50%; background: radial-gradient(circle, rgba(150,110,60,.14) 0%, transparent 65%); }
    .veta { position: absolute; inset: 0; opacity: .5; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='600' viewBox='0 0 600 600'%3E%3Cg fill='none' stroke='%23c9a35a' stroke-opacity='.5'%3E%3Cpath d='M-40 120C90 60 180 190 300 140S470 40 660 110' stroke-width='1.2'/%3E%3Cpath d='M-40 150C90 92 180 218 300 170S470 72 660 142' stroke-opacity='.25'/%3E%3Cpath d='M-40 430C110 360 200 470 320 430S480 330 660 400' stroke-width='1'/%3E%3Cpath d='M-40 462C110 392 200 500 320 462S480 362 660 432' stroke-opacity='.22'/%3E%3Cpath d='M460 -20C430 140 540 240 500 400S520 560 480 640' stroke-width='.9' stroke-opacity='.35'/%3E%3C/g%3E%3C/svg%3E"); background-size: 760px 760px; mix-blend-mode: screen; -webkit-mask-image: radial-gradient(90% 90% at 70% 50%, rgba(0,0,0,.9), transparent 90%); mask-image: radial-gradient(90% 90% at 70% 50%, rgba(0,0,0,.9), transparent 90%); }
    .arco { position: absolute; right: -140px; top: 50%; width: 620px; height: 620px; margin-top: -310px; border-radius: 50%; border: 1px solid rgba(201,163,90,.16); box-shadow: 0 0 0 26px rgba(201,163,90,.035), inset 0 0 0 26px rgba(201,163,90,.035), 0 0 0 60px rgba(201,163,90,.025); }
    .arco::before { content: ""; position: absolute; inset: 90px; border-radius: 50%; border: 1px solid rgba(201,163,90,.14); }
    .entramado { position: absolute; inset: 0; opacity: .55; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='72' height='72' viewBox='0 0 72 72'%3E%3Cg fill='none' stroke='%23c9a35a' stroke-opacity='.22'%3E%3Cpath d='M36 4l32 32-32 32L4 36z'/%3E%3Cpath d='M36 18l18 18-18 18-18-18z'/%3E%3Cpath d='M36 28l8 8-8 8-8-8z'/%3E%3C/g%3E%3C/svg%3E"); background-size: 150px 150px; -webkit-mask-image: radial-gradient(80% 80% at 55% 45%, rgba(0,0,0,.9) 0%, rgba(0,0,0,.4) 60%, transparent 100%); mask-image: radial-gradient(80% 80% at 55% 45%, rgba(0,0,0,.9) 0%, rgba(0,0,0,.4) 60%, transparent 100%); }
    .brillo { position: absolute; right: -60px; top: 14%; width: 520px; height: 180px; background: radial-gradient(ellipse at center, rgba(255,220,150,.22) 0%, rgba(201,163,90,.1) 40%, transparent 72%); transform: rotate(-28deg); filter: blur(6px); }
    .brillo2 { position: absolute; left: 6%; bottom: 6%; width: 420px; height: 140px; background: radial-gradient(ellipse at center, rgba(201,163,90,.16) 0%, transparent 70%); transform: rotate(18deg); filter: blur(8px); }
    .lineas { position: absolute; right: 56px; top: 72px; bottom: 72px; width: 1px; background: linear-gradient(180deg, transparent, rgba(201,163,90,.45) 15%, rgba(201,163,90,.45) 85%, transparent); }
    .lineas::after { content: ""; position: absolute; left: 10px; top: 8%; bottom: 8%; width: 1px; background: linear-gradient(180deg, transparent, rgba(201,163,90,.2), transparent); }
    .marca-agua { position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%) rotate(-90deg); font-family: Georgia, serif; font-size: 132px; letter-spacing: .3em; color: rgba(201,163,90,.075); white-space: nowrap; text-transform: uppercase; }
    .polvo { position: absolute; inset: 0; opacity: .55; background-image: radial-gradient(1.2px 1.2px at 12% 22%, rgba(241,216,154,.75), transparent), radial-gradient(1px 1px at 28% 68%, rgba(241,216,154,.5), transparent), radial-gradient(1.4px 1.4px at 46% 14%, rgba(241,216,154,.6), transparent), radial-gradient(1px 1px at 64% 78%, rgba(241,216,154,.55), transparent), radial-gradient(1.2px 1.2px at 82% 32%, rgba(241,216,154,.65), transparent), radial-gradient(1px 1px at 92% 62%, rgba(241,216,154,.5), transparent), radial-gradient(1px 1px at 8% 84%, rgba(241,216,154,.45), transparent), radial-gradient(1.3px 1.3px at 54% 46%, rgba(241,216,154,.4), transparent); }
    .grano { position: absolute; inset: 0; opacity: .06; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='2'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E"); }
    .vineta { position: absolute; inset: 0; background: radial-gradient(120% 100% at 50% 45%, transparent 45%, rgba(0,0,0,.55) 100%); }
    .marco-oro { position: absolute; inset: 16px; border: 1px solid rgba(201,163,90,.4); border-radius: 3px; }
    .marco-oro::before { content: ""; position: absolute; inset: 6px; border: 1px solid rgba(201,163,90,.16); border-radius: 2px; }
    .marco-oro i { position: absolute; width: 12px; height: 12px; border: 1px solid #e2bd76; background: #120f0c; transform: rotate(45deg); }
    .marco-oro i:nth-child(1) { top: -7px; left: -7px; }
    .marco-oro i:nth-child(2) { top: -7px; right: -7px; }
    .marco-oro i:nth-child(3) { bottom: -7px; left: -7px; }
    .marco-oro i:nth-child(4) { bottom: -7px; right: -7px; }
    @media (max-width: 820px) { .faja { display: none; } .arco { right: -260px; opacity: .6; } .marca-agua { font-size: 84px; } }
    @media (prefers-reduced-motion: reduce) { .rayos { animation: none; } }
  `],
})
export class AuthBackdropComponent {}
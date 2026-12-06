import json,statistics as st,math,os
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
here=os.path.dirname(os.path.abspath(__file__))
d=json.load(open(os.path.join(here,'ten_year.json')))
TXT='#1f1f1f'; SEC='#6b6b6b'; GRID='#e6e6e6'; W=2
fig,axes=plt.subplots(3,1,figsize=(11,9.5),sharex=True,gridspec_kw={'height_ratios':[1.1,1.6,2.1]})
panels=[(f"After a drop of more than 10%  (n={len(d['drop'])}; label = drop year)",d['drop'],'#257de0',True),
        (f"After a gain of more than 10%  (n={len(d['gain'])})",d['gain'],'#f47230',False),
        (f"All years, for reference  (n={len(d['all'])})",d['all'],'#8a8a8a',False)]
for ax,(title,pts,c,lab) in zip(axes,panels):
    bins={}
    for y,r in sorted(pts,key=lambda p:p[1]): bins.setdefault(math.floor(r/W),[]).append((y,r))
    mx=max(len(v) for v in bins.values())
    for b,v in bins.items():
        for k,(y,r) in enumerate(v):
            x=b*W+W/2; ax.scatter(x,k+0.5,s=95,color=c,edgecolor='white',linewidth=1.5,zorder=3)
            if lab: ax.text(x+0.32,k+0.5,str(y-1),va='center',fontsize=8.5,color=SEC)
    vals=[r for _,r in pts]; med=st.median(vals); mean=st.mean(vals)
    ax.axvline(mean,color=TXT,lw=1.2,ls='--',zorder=2)
    ax.text(mean+0.15,mx+0.35,f"mean {mean:.1f}%/yr",fontsize=9,color=TXT)
    ax.axvline(0,color='#b0b0b0',lw=1,zorder=1)
    ax.set_ylim(0,mx+1.2); ax.set_yticks([])
    ax.set_title(title,loc='left',fontsize=12,color=TXT,fontweight='bold')
    ax.text(1,1.02,f"mean {mean:.1f}%   ·   median {med:.1f}%   ·   sd {st.stdev(vals):.1f} pts   ·   worst {min(vals):+.1f}%   ·   best {max(vals):+.1f}%",
            transform=ax.transAxes,ha='right',va='bottom',fontsize=9,color=SEC)
    for s in ['top','right','left']: ax.spines[s].set_visible(False)
    ax.spines['bottom'].set_color('#c8c8c8'); ax.grid(axis='x',color=GRID,lw=0.8,zorder=0)
axes[-1].set_xlim(-4,22); axes[-1].set_xticks(range(-4,23,2))
axes[-1].set_xticklabels([f"{t:+d}%" if t else "0%" for t in range(-4,23,2)],color=SEC)
axes[-1].set_xlabel("Annualized total return over the next 10 calendar years (S&P 500, dividends reinvested). Each dot is one starting year, binned in 2-point steps.",color=SEC,fontsize=9.5)
fig.suptitle("S&P 500: the next 10 years after a big down year vs. a big up year (prior years 1901–2015)",x=0.06,ha='left',fontsize=14,color=TXT,fontweight='bold')
fig.text(0.06,0.005,"Data: Shiller monthly S&P Composite (Dec-average to Dec-average), from data/sp500.json in this repo. 10-year windows overlap, so neighboring dots are not independent.",fontsize=8,color=SEC)
fig.tight_layout(rect=(0,0.015,1,0.97))
fig.savefig(os.path.join(here,'ten_year_returns.png'),dpi=160)

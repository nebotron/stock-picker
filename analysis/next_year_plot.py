import json,statistics as st,math
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
yr={int(k):v*100 for k,v in json.load(open(__import__('os').path.join(__import__('os').path.dirname(__file__),'years.json'))).items()}
ys=sorted(yr)
down=[(y+1,yr[y+1]) for y in ys if y+1 in yr and yr[y]<-10]
up=[(y+1,yr[y+1]) for y in ys if y+1 in yr and yr[y]>10]
allr=[(y,yr[y]) for y in ys]
TXT='#1f1f1f'; SEC='#6b6b6b'; GRID='#e6e6e6'
fig,axes=plt.subplots(3,1,figsize=(11,9.5),sharex=True,gridspec_kw={'height_ratios':[1,1.6,2.1]})
panels=[(f"After a drop of more than 10%  (n={len(down)}; each dot labeled with the year it shows)",down,'#257de0',True),
        (f"After a gain of more than 10%  (n={len(up)})",up,'#f47230',False),
        (f"All years, for reference  (n={len(allr)})",allr,'#8a8a8a',False)]
for ax,(title,pts,c,lab) in zip(axes,panels):
    bins={}
    for y,r in sorted(pts,key=lambda p:p[1]):
        b=math.floor(r/10); bins.setdefault(b,[]).append((y,r))
    mx=max(len(v) for v in bins.values())
    for b,v in bins.items():
        for k,(y,r) in enumerate(v):
            x=b*10+5; ax.scatter(x,k+0.5,s=95,color=c,edgecolor='white',linewidth=1.5,zorder=3)
            if lab: ax.text(x+1.6,k+0.5,str(y),va='center',fontsize=8.5,color=SEC)
    vals=[r for _,r in pts]; med=st.median(vals); mean=st.mean(vals)
    pos=sum(r>0 for r in vals)/len(vals)*100
    ax.axvline(med,color=TXT,lw=1.2,ls='--',zorder=2)
    ax.text(med+0.8,mx+0.35,f"median {med:+.0f}%",fontsize=9,color=TXT)
    ax.axvline(0,color='#b0b0b0',lw=1,zorder=1)
    ax.set_ylim(0,mx+1.2); ax.set_yticks([])
    ax.set_title(title,loc='left',fontsize=12,color=TXT,fontweight='bold')
    ax.text(1,1.02,f"mean {mean:+.1f}%   ·   median {med:+.1f}%   ·   sd {st.stdev(vals):.0f} pts   ·   up {pos:.0f}% of the time   ·   worst {min(vals):+.0f}%   ·   best {max(vals):+.0f}%",
            transform=ax.transAxes,ha='right',va='bottom',fontsize=9,color=SEC)
    for s in ['top','right','left']: ax.spines[s].set_visible(False)
    ax.spines['bottom'].set_color('#c8c8c8'); ax.grid(axis='x',color=GRID,lw=0.8,zorder=0)
axes[-1].set_xlim(-50,60); axes[-1].set_xticks(range(-50,61,10))
axes[-1].set_xticklabels([f"{t:+d}%" if t else "0%" for t in range(-50,61,10)],color=SEC)
axes[-1].set_xlabel("Next calendar year's total return (S&P 500, dividends reinvested). Each dot is one year, binned in 10-point steps.",color=SEC,fontsize=9.5)
fig.suptitle("S&P 500: what happened the year after a big down year vs. a big up year, 1901–2025",x=0.06,ha='left',fontsize=14,color=TXT,fontweight='bold')
fig.text(0.06,0.005,"Data: Shiller monthly S&P Composite (Dec-average to Dec-average, so annual moves are slightly smoothed), from data/sp500.json in this repo.",fontsize=8,color=SEC)
fig.tight_layout(rect=(0,0.015,1,0.97))
fig.savefig(__import__('os').path.join(__import__('os').path.dirname(__file__),'next_year_returns.png'),dpi=160)

export const livePalette={
  light:{ink:'#18241B',panel:'#FFFFFF',page:'#EDF5EE',brand:'#146649',muted:'#4C6053',selectedInk:'#FFFFFF'},
  dark:{ink:'#F3F4F3',panel:'#202823',page:'#111713',brand:'#15764B',muted:'#A5B6AA',selectedInk:'#FFFFFF'},
} as const;
export type LivePalette=(typeof livePalette)[keyof typeof livePalette];

export function contrastRatio(a:string,b:string){
  function lightness(hex:string){
    if(!/^#[0-9a-fA-F]{6}$/.test(hex))throw new Error('Expected 6-digit sRGB color');
    const colors=[1,3,5].map(i=>{
      const channel=Number.parseInt(hex.slice(i,i+2),16)/255;
      return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
    });
    return colors[0]*0.2126+colors[1]*0.7152+colors[2]*0.0722;
  }
  const [l1,l2]=[lightness(a),lightness(b)].sort((m,n)=>n-m);
  return (l1+0.05)/(l2+0.05);
}

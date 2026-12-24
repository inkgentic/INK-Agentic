# Hero picture: an ink bottle, a fountain pen and a ledger on pink blotting paper.
# blender -b -P art/desk.py -- out.png 900
import bpy, sys, math, random
from mathutils import Vector
out, width = sys.argv[sys.argv.index('--')+1:][:2]; width=int(width)
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene
def mat(name,col,rough=.5,metal=0,trans=0,ior=1.45,coat=0):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*col,1); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal
    b.inputs['Transmission Weight'].default_value=trans; b.inputs['IOR'].default_value=ior; b.inputs['Coat Weight'].default_value=coat
    return m
def fibre(m,scale,strength,dark):
    t=m.node_tree; n=t.nodes; l=t.links; b=n['Principled BSDF']; base=b.inputs['Base Color'].default_value[:]
    tc=n.new('ShaderNodeTexCoord'); no=n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=scale; no.inputs['Detail'].default_value=8
    l.new(tc.outputs['Object'],no.inputs['Vector'])
    mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.inputs[6].default_value=base; mx.inputs[7].default_value=(*[c*dark for c in base[:3]],1)
    l.new(no.outputs['Fac'],mx.inputs[0]); l.new(mx.outputs[2],b.inputs['Base Color'])
    bu=n.new('ShaderNodeBump'); bu.inputs['Strength'].default_value=strength; bu.inputs['Distance'].default_value=.01
    l.new(no.outputs['Fac'],bu.inputs['Height']); l.new(bu.outputs['Normal'],b.inputs['Normal'])
def lathe(name,prof,m,loc=(0,0,0),steps=96):
    vs=[];fs=[];n=len(prof)
    for i in range(steps):
        a=2*math.pi*i/steps
        vs+= [(r*math.cos(a),r*math.sin(a),z) for r,z in prof]
    for i in range(steps):
        j=(i+1)%steps
        for k in range(n-1): fs.append((i*n+k,j*n+k,j*n+k+1,i*n+k+1))
    me=bpy.data.meshes.new(name); me.from_pydata(vs,[],fs); me.update()
    o=bpy.data.objects.new(name,me); S.collection.objects.link(o); o.location=loc; me.materials.append(m)
    for p in me.polygons: p.use_smooth=True
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT'); o.select_set(False)
    e=o.modifiers.new('e','EDGE_SPLIT'); e.split_angle=math.radians(38)
    return o
def rounded(name,size,loc,m,r=.02,rot=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.name=name; o.scale=size; bpy.ops.object.transform_apply(location=False,scale=True)
    o.rotation_euler[2]=rot; b=o.modifiers.new('b','BEVEL'); b.width=r; b.segments=4; o.data.materials.append(m); return o
pink=mat('blotter',(.84,.36,.30),.95); fibre(pink,60,.5,.86)
paper=mat('paper',(.90,.87,.80),.9); fibre(paper,40,.25,.95)
ink=mat('ink',(.006,.008,.055),.08,coat=1)
glass=mat('glass',(.93,.97,1),.0,trans=1,ior=1.5)
black=mat('resin',(.012,.013,.035),.13,coat=1)
gold=mat('gold',(.86,.58,.24),.2,1)
rule=mat('rule',(.55,.62,.80),.9); red=mat('red',(.75,.12,.10),.9)
inkdry=mat('inkdry',(.02,.03,.20),.6)
bpy.ops.mesh.primitive_plane_add(size=60); bpy.context.object.data.materials.append(pink)
# ledger
P=(2.6,-1.0); R=math.radians(-11)
def onpage(x,y,z=0): 
    c,s=math.cos(R),math.sin(R); return (P[0]+x*c-y*s,P[1]+x*s+y*c,z)
for i in range(7): rounded('leaf',(5.2+random.uniform(-.02,.02),6.6,.012),(*onpage(random.uniform(-.03,.03),random.uniform(-.03,.03))[:2],.01+i*.013),paper,.003,R+random.uniform(-.006,.006))
top=.0975
for i in range(13): rounded('r',(4.9,.008,.0012),onpage(0,2.5-i*.43,top),rule,.0003,R)
rounded('m',(.010,6.5,.0012),onpage(-1.75,0,top),red,.0003,R)
def stroke(pts,w,z=top+.002):
    cu=bpy.data.curves.new('s','CURVE'); cu.dimensions='3D'; cu.bevel_depth=w; cu.materials.append(inkdry)
    sp=cu.splines.new('NURBS'); sp.points.add(len(pts)-1); sp.use_endpoint_u=True; sp.order_u=4
    for p,(x,y) in zip(sp.points,pts): p.co=(*onpage(x,y,z),1); p.radius=random.uniform(.6,1.25)
    o=bpy.data.objects.new('s',cu); S.collection.objects.link(o); o.scale[2]=1
def scrawl(x0,x1,y,h=.13):
    x=x0; pts=[]
    while x<x1:
        w=random.uniform(.045,.085); k=random.choice([1,1,1,2.0,-.9])
        pts+=[(x,y+.01),(x+w*.9,y+h*k*.9),(x+w*.35,y+h*k),(x+w*.7,y+.0)]; x+=w
        if random.random()<.17 and len(pts)>8: stroke(pts,.0095); pts=[]; x+=.11
    if len(pts)>3: stroke(pts,.0095)
for i,(a,b) in enumerate([(-1.6,.9),(-1.6,1.3),(-1.6,.5),(-1.6,1.1),(-1.6,-.1)]):
    y=2.10-i*.43; scrawl(a,b,y); scrawl(-2.35,-1.9,y)
    if i<4: scrawl(1.65,2.3,y)
endpt=onpage(-.02,2.10-4*.43,top+.01)
# bottle, round shouldered
B=(1.05,3.15,0)
lathe('bottle',[(0,.0),(.98,.0),(1.10,.05),(1.14,.16),(1.14,1.02),(1.08,1.20),(.88,1.36),(.62,1.44),(.56,1.50),(.56,1.80),(.60,1.82),(.60,1.90),(.46,1.90),(.44,1.50),(.52,1.38),(.80,1.28),(1.00,1.14),(1.05,1.00),(1.05,.22),(.98,.16),(0,.16)],glass,B)
lathe('inkin',[(0,.165),(.975,.165),(1.047,.225),(1.047,.86),(1.02,.845),(0,.84)],ink,B)
label=lathe('label',[(1.150,.30),(1.150,.80)],paper,B)
import bmesh
bm=bmesh.new(); bm.from_mesh(label.data)
bmesh.ops.delete(bm,geom=[f for f in bm.faces if not (-math.pi*.78<math.atan2(f.calc_center_median().y,f.calc_center_median().x)<-math.pi*.28)],context='FACES'); bm.to_mesh(label.data); bm.free()
# the cap lies beside the bottle: it is off, the pen may write
cap=lathe('cap',[(0,.52),(.60,.52),(.66,.47),(.66,.04),(.63,.0),(.56,.0),(.56,.40),(0,.40)],black,(3.1,3.35,0))
lathe('capring',[(.665,.05),(.675,.06),(.675,.12),(.665,.13)],gold,(3.1,3.35,0))
# pen along +Z from the nib tip, then laid at an angle with the tip on the last word
body=[]
body.append(lathe('section',[(0,.62),(.13,.62),(.15,.66),(.165,1.1),(.19,1.35),(.19,1.40)],black))
body.append(lathe('ring',[(.19,1.40),(.215,1.41),(.215,1.49),(.20,1.50)],gold))
body.append(lathe('barrel',[(.20,1.50),(.235,1.56),(.26,2.6),(.25,3.9),(.20,4.75),(.13,5.05),(0,5.12)],black))
body.append(lathe('ring2',[(.225,4.40),(.24,4.41),(.236,4.47),(.215,4.48)],gold))
vs=[];fs=[];N=22;M=12
for i in range(N+1):
    t=i/N; z=.72*t; w=.012+.135*math.sin(min(1,t*1.15)*math.pi/2)**1.5 if t<.87 else .147-.25*(t-.87)
    for j in range(M+1):
        a=(j/M-.5)*2.0; vs.append((w*math.sin(a),-.10+.115*math.cos(a)*(.35+.65*t)+.03*(1-t),z))
for i in range(N):
    for j in range(M): k=i*(M+1)+j; fs.append((k,k+1,k+M+2,k+M+1))
me=bpy.data.meshes.new('nib'); me.from_pydata(vs,[],fs); nib=bpy.data.objects.new('nib',me); S.collection.objects.link(nib); me.materials.append(gold)
for p in me.polygons:p.use_smooth=True
so=nib.modifiers.new('s','SOLIDIFY'); so.thickness=.014; body.append(nib)
body.append(lathe('feed',[(0,.12),(.03,.14),(.075,.62),(.075,.7)],black))
bpy.ops.object.empty_add(location=(endpt[0],endpt[1],endpt[2]+.02)); E=bpy.context.object
for o in body: o.parent=E
d=Vector((.62,-.52,.42)).normalized(); E.rotation_mode='QUATERNION'; E.rotation_quaternion=d.to_track_quat('Z','Y')
# drops on the blotter
def blot(x,y,r):
    n=40; ph=[random.uniform(0,6.28) for _ in range(5)]
    v=[(x,y,.004)]+[(x+r*(1+.07*sum(math.sin(k*(k2+2)*2*math.pi/n+ph[k2]) for k2 in range(5))/1.6)*math.cos(2*math.pi*k/n),y+r*(1+.07*sum(math.sin(k*(k2+2)*2*math.pi/n+ph[k2]) for k2 in range(5))/1.6)*math.sin(2*math.pi*k/n),.004) for k in range(n)]
    me=bpy.data.meshes.new('b'); me.from_pydata(v,[],[(0,k+1,(k+1)%n+1) for k in range(n)]); o=bpy.data.objects.new('b',me); S.collection.objects.link(o); me.materials.append(inkdry)
for x,y,r in [(-.75,2.15,.20),(-1.15,1.72,.07),(-.50,1.68,.045),(-1.62,2.25,.035)]: blot(x,y,r)
# window light
def area(loc,look,size,power,col,sy=None):
    l=bpy.data.lights.new('a','AREA'); l.energy=power; l.size=size; l.color=col
    if sy: l.shape='RECTANGLE'; l.size_y=sy
    o=bpy.data.objects.new('a',l); S.collection.objects.link(o); o.location=loc; o.rotation_euler=(Vector(look)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
sun=bpy.data.lights.new('sun','SUN'); sun.energy=3.4; sun.angle=.03; sun.color=(1,.90,.78); so=bpy.data.objects.new('sun',sun); S.collection.objects.link(so); so.rotation_euler=(math.radians(52),0,math.radians(128))
area((-6,7,8),(1,0,0),6,420,(1,.95,.90)); area((9,-3,7),(1,0,0),5,130,(.75,.82,1))
W=bpy.data.worlds.new('w'); S.world=W; W.use_nodes=True; W.node_tree.nodes['Background'].inputs[0].default_value=(.95,.86,.84,1); W.node_tree.nodes['Background'].inputs[1].default_value=.55
cam=bpy.data.cameras.new('c'); cam.lens=46; co=bpy.data.objects.new('c',cam); S.collection.objects.link(co); S.camera=co
co.location=(-1.0,-9.4,10.6); co.rotation_euler=(Vector((-1.0,1.05,0))-co.location).to_track_quat('-Z','Y').to_euler()
S.render.engine='CYCLES'
pr=bpy.context.preferences.addons['cycles'].preferences
try:
    pr.compute_device_type='OPTIX'; pr.get_devices()
    for x in pr.devices: x.use=x.type=='OPTIX'
    S.cycles.device='GPU'
except Exception as e: print(e)
S.cycles.samples=96 if width<1200 else 260; S.cycles.use_denoising=True; S.cycles.transmission_bounces=16; S.cycles.max_bounces=18
S.view_settings.view_transform='AgX'; S.view_settings.look='AgX - Medium High Contrast'; S.view_settings.exposure=.25
S.render.resolution_x=width; S.render.resolution_y=int(width*.6); S.render.filepath=out
bpy.ops.render.render(write_still=True)

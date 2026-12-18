"""Unreal Editor setup for M-2 Motorway Rush.

Imports textures and sounds, builds the M_M2Surface material and the M2Motorway level.
Run from the editor (Tools > Execute Python Script) or headless:
  UnrealEditor-Cmd.exe M2MotorwayRush.uproject -run=pythonscript -script=SourceAssets/setup_project.py
Safe to run again: existing assets are replaced.
"""
import os
import unreal

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.normpath(os.path.join(HERE, "..", "..", "..", "public", "assets"))
tools = unreal.AssetToolsHelpers.get_asset_tools()
eal = unreal.EditorAssetLibrary
mel = unreal.MaterialEditingLibrary


def log(msg):
    unreal.log("M2 setup: " + msg)


def import_files(files, dest):
    tasks = []
    for f in files:
        if not os.path.exists(f):
            log("missing " + f)
            continue
        t = unreal.AssetImportTask()
        t.filename = f
        t.destination_path = dest
        t.automated = True
        t.replace_existing = True
        t.save = True
        tasks.append(t)
    tools.import_asset_tasks(tasks)
    log("imported %d files into %s" % (len(tasks), dest))


# ---- textures --------------------------------------------------------------------------------
tex = [os.path.join(WEB, "textures", n) for n in ("asphalt_diff.jpg", "grass_ground.jpg", "grass_dry.jpg", "soil_field.jpg", "concrete.jpg")]
tex.append(os.path.join(WEB, "vegetation", "bark_bluegum.jpg"))
import_files(tex, "/Game/M2/Textures")

# ---- sounds ----------------------------------------------------------------------------------
audio_dir = os.path.join(HERE, "Audio")
import_files([os.path.join(audio_dir, f) for f in sorted(os.listdir(audio_dir)) if f.endswith(".wav")], "/Game/M2/Audio")
for name in ("engine", "siren"):
    path = "/Game/M2/Audio/" + name
    snd = eal.load_asset(path)
    if snd:
        snd.set_editor_property("looping", True)
        eal.save_asset(path)

# ---- material --------------------------------------------------------------------------------
MAT = "/Game/M2/Materials/M_M2Surface"
if eal.does_asset_exist(MAT):
    eal.delete_asset(MAT)
mat = tools.create_asset("M_M2Surface", "/Game/M2/Materials", unreal.Material, unreal.MaterialFactoryNew())


def expr(cls, x, y):
    return mel.create_material_expression(mat, cls, x, y)


color = expr(unreal.MaterialExpressionVectorParameter, -900, -200)
color.set_editor_property("parameter_name", "Color")
color.set_editor_property("default_value", unreal.LinearColor(1, 1, 1, 1))

texp = expr(unreal.MaterialExpressionTextureSampleParameter2D, -900, 50)
texp.set_editor_property("parameter_name", "Tex")
white = eal.load_asset("/Engine/EngineResources/WhiteSquareTexture")
if white:
    texp.set_editor_property("texture", white)

use_tex = expr(unreal.MaterialExpressionScalarParameter, -900, 300)
use_tex.set_editor_property("parameter_name", "UseTex")
use_tex.set_editor_property("default_value", 0.0)

one = expr(unreal.MaterialExpressionConstant3Vector, -650, 0)
one.set_editor_property("constant", unreal.LinearColor(1, 1, 1, 1))

lerp = expr(unreal.MaterialExpressionLinearInterpolate, -500, 50)
mel.connect_material_expressions(one, "", lerp, "A")
mel.connect_material_expressions(texp, "RGB", lerp, "B")
mel.connect_material_expressions(use_tex, "", lerp, "Alpha")

base = expr(unreal.MaterialExpressionMultiply, -300, -100)
mel.connect_material_expressions(color, "", base, "A")
mel.connect_material_expressions(lerp, "", base, "B")
mel.connect_material_property(base, "", unreal.MaterialProperty.MP_BASE_COLOR)

rough = expr(unreal.MaterialExpressionScalarParameter, -500, 300)
rough.set_editor_property("parameter_name", "Roughness")
rough.set_editor_property("default_value", 0.6)
mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)

metal = expr(unreal.MaterialExpressionScalarParameter, -500, 420)
metal.set_editor_property("parameter_name", "Metallic")
metal.set_editor_property("default_value", 0.0)
mel.connect_material_property(metal, "", unreal.MaterialProperty.MP_METALLIC)

emis = expr(unreal.MaterialExpressionScalarParameter, -500, 540)
emis.set_editor_property("parameter_name", "Emissive")
emis.set_editor_property("default_value", 0.0)
emul = expr(unreal.MaterialExpressionMultiply, -250, 450)
mel.connect_material_expressions(base, "", emul, "A")
mel.connect_material_expressions(emis, "", emul, "B")
mel.connect_material_property(emul, "", unreal.MaterialProperty.MP_EMISSIVE_COLOR)

for flag in ("used_with_instanced_static_meshes", "used_with_skeletal_mesh"):
    mat.set_editor_property(flag, True)
mel.recompile_material(mat)
eal.save_asset(MAT)
log("material built")

# ---- level -----------------------------------------------------------------------------------
MAP = "/Game/M2/Maps/M2Motorway"
les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
if eal.does_asset_exist(MAP):
    les.load_level(MAP)
    for a in eas.get_all_level_actors():
        if not isinstance(a, unreal.WorldSettings):
            eas.destroy_actor(a)
else:
    les.new_level(MAP)


def spawn(cls, loc=(0, 0, 0), rot=(0, 0, 0), label=None):
    a = eas.spawn_actor_from_class(cls, unreal.Vector(*loc), unreal.Rotator(*rot))
    if label:
        a.set_actor_label(label)
    return a


sun = spawn(unreal.DirectionalLight, (0, 0, 1000), (0, -38, 110), "Sun")
sc = sun.get_component_by_class(unreal.DirectionalLightComponent)
sc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
sc.set_editor_property("atmosphere_sun_light", True)
sc.set_editor_property("intensity", 9.0)
sc.set_editor_property("dynamic_shadow_distance_movable_light", 25000.0)

spawn(unreal.SkyAtmosphere, label="SkyAtmosphere")
sky = spawn(unreal.SkyLight, (0, 0, 500), label="SkyLight")
slc = sky.get_component_by_class(unreal.SkyLightComponent)
slc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
slc.set_editor_property("real_time_capture", True)

fog = spawn(unreal.ExponentialHeightFog, (0, 0, 0), label="PunjabHaze")
fc = fog.get_component_by_class(unreal.ExponentialHeightFogComponent)
fc.set_editor_property("fog_density", 0.012)
fc.set_editor_property("fog_height_falloff", 0.08)
fc.set_editor_property("fog_inscattering_luminance", unreal.LinearColor(0.55, 0.52, 0.45, 1))

try:
    spawn(unreal.VolumetricCloud, label="Clouds")
except Exception as e:  # cloud is optional
    log("no clouds: %s" % e)

ppv = spawn(unreal.PostProcessVolume, label="PostProcess")
ppv.set_editor_property("unbound", True)
s = ppv.get_editor_property("settings")
s.set_editor_property("override_motion_blur_amount", True)
s.set_editor_property("motion_blur_amount", 0.35)
s.set_editor_property("override_bloom_intensity", True)
s.set_editor_property("bloom_intensity", 0.6)
ppv.set_editor_property("settings", s)

ws = unreal.EditorLevelLibrary.get_editor_world().get_world_settings()
gm = unreal.load_class(None, "/Script/M2MotorwayRush.M2GameMode")
if gm:
    ws.set_editor_property("default_game_mode", gm)

les.save_current_level()
log("level saved: " + MAP)

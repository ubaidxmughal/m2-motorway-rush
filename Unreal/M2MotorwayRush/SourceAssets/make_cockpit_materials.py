# Creates two materials for the first-person cabin:
#   /Game/M2/Materials/M_PaintHeadliner - two-sided: car paint (param "Paint") outside, light fabric headliner inside
#   /Game/M2/Materials/M_Invisible      - masked, fully cut out (hides a mesh section)
import unreal
at = unreal.AssetToolsHelpers.get_asset_tools()
mel = unreal.MaterialEditingLibrary
fac = unreal.MaterialFactoryNew()
path = "/Game/M2/Materials"

def fresh(name):
    full = f"{path}/{name}"
    if unreal.EditorAssetLibrary.does_asset_exist(full):
        unreal.EditorAssetLibrary.delete_asset(full)
    return at.create_asset(name, path, unreal.Material, fac)

m = fresh("M_PaintHeadliner")
m.set_editor_property("two_sided", True)
paint = mel.create_material_expression(m, unreal.MaterialExpressionVectorParameter, -600, -200)
paint.set_editor_property("parameter_name", "Paint")
paint.set_editor_property("default_value", unreal.LinearColor(0.75, 0.16, 0.03, 1))
liner = mel.create_material_expression(m, unreal.MaterialExpressionVectorParameter, -600, 0)
liner.set_editor_property("parameter_name", "Headliner")
liner.set_editor_property("default_value", unreal.LinearColor(0.42, 0.41, 0.39, 1))
sign = mel.create_material_expression(m, unreal.MaterialExpressionTwoSidedSign, -600, 200)
k = mel.create_material_expression(m, unreal.MaterialExpressionSaturate, -400, 200)   # front face = 1, back = 0 (-1 -> 0)
mel.connect_material_expressions(sign, "", k, "")
lerp = mel.create_material_expression(m, unreal.MaterialExpressionLinearInterpolate, -250, 0)
mel.connect_material_expressions(liner, "", lerp, "A")
mel.connect_material_expressions(paint, "", lerp, "B")
mel.connect_material_expressions(k, "", lerp, "Alpha")
mel.connect_material_property(lerp, "", unreal.MaterialProperty.MP_BASE_COLOR)
rough = mel.create_material_expression(m, unreal.MaterialExpressionLinearInterpolate, -250, 250)
c1 = mel.create_material_expression(m, unreal.MaterialExpressionConstant, -400, 300); c1.set_editor_property("r", 0.95)
c2 = mel.create_material_expression(m, unreal.MaterialExpressionConstant, -400, 380); c2.set_editor_property("r", 0.3)
mel.connect_material_expressions(c1, "", rough, "A")
mel.connect_material_expressions(c2, "", rough, "B")
mel.connect_material_expressions(k, "", rough, "Alpha")
mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
mel.recompile_material(m)
unreal.EditorAssetLibrary.save_loaded_asset(m)

inv = fresh("M_Invisible")
inv.set_editor_property("blend_mode", unreal.BlendMode.BLEND_MASKED)
zero = mel.create_material_expression(inv, unreal.MaterialExpressionConstant, -300, 0)
mel.connect_material_property(zero, "", unreal.MaterialProperty.MP_OPACITY_MASK)
mel.recompile_material(inv)
unreal.EditorAssetLibrary.save_loaded_asset(inv)

# which slots does the cabin have?
cab = unreal.load_asset("/Game/M2/Models/web/rhd_cabin/rhd_cabin")
names = [str(s.material_slot_name) for s in cab.static_materials]
open(unreal.Paths.project_saved_dir() + "cockpit_materials.txt", "w").write("ok\ncabin slots: " + ", ".join(names) + "\n")

"""Imports the cockpit interior (SourceAssets/Models/interior/car_interior.glb, CC-BY "Car interior" by Gerhald)
keeping the steering wheel as its own mesh, and reports the meshes and bounds."""
import os
import unreal
HERE = os.path.dirname(os.path.abspath(__file__))
eal = unreal.EditorAssetLibrary
dest = "/Game/M2/Models/interior"
if eal.does_directory_exist(dest):
    eal.delete_directory(dest)
mgr = unreal.InterchangeManager.get_interchange_manager_scripted()
src = mgr.create_source_data(os.path.join(HERE, "Models", "interior", "car_interior.glb"))
params = unreal.ImportAssetParameters()
params.is_automated = True
pipe = unreal.InterchangeGenericAssetsPipeline()
pipe.get_editor_property("mesh_pipeline").set_editor_property("combine_static_meshes_behavior", unreal.InterchangeCombineStaticMeshesBehavior.DO_NOT_COMBINE)
params.override_pipelines.append(unreal.SoftObjectPath(pipe.get_path_name()))
mgr.import_asset(dest, src, params)
unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
out = []
for p in eal.list_assets(dest, recursive=True):
    a = eal.load_asset(p)
    if isinstance(a, unreal.StaticMesh):
        b = a.get_bounding_box()
        out.append("%s min=(%.1f,%.1f,%.1f) max=(%.1f,%.1f,%.1f) tris=%d" % (p, b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, a.get_num_triangles(0)))
open(os.path.join(HERE, "..", "Saved", "interior_report.txt"), "w").write("\n".join(out))

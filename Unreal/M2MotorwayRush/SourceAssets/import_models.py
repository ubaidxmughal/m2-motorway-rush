"""Imports SourceAssets/Models/*.glb into /Game/M2/Models/<name>/ and reports what was created.
Vehicles and buildings are combined into one static mesh; the dog keeps its skeleton and animations."""
import os
import unreal

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "Models")
eal = unreal.EditorAssetLibrary
mgr = unreal.InterchangeManager.get_interchange_manager_scripted()

for f in sorted(os.listdir(SRC)):
    if not f.endswith(".glb"):
        continue
    name = f[:-4]
    dest = "/Game/M2/Models/" + name
    if eal.does_directory_exist(dest):
        eal.delete_directory(dest)
    src = mgr.create_source_data(os.path.join(SRC, f))
    params = unreal.ImportAssetParameters()
    params.is_automated = True
    pipe = unreal.InterchangeGenericAssetsPipeline()
    mp = pipe.get_editor_property("mesh_pipeline")
    mp.set_editor_property("combine_static_meshes_behavior", unreal.InterchangeCombineStaticMeshesBehavior.VISIBLE_ONLY if name != "dog" else unreal.InterchangeCombineStaticMeshesBehavior.DO_NOT_COMBINE)
    if name in ("coach", "alto", "police", "truck_bedford"):
        mp.set_editor_property("build_nanite", True)
    params.override_pipelines.append(unreal.SoftObjectPath(pipe.get_path_name()))
    mgr.import_asset(dest, src, params)
    unreal.log("M2 import: %s done" % name)

unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)

# report
lines = []
for path in eal.list_assets("/Game/M2/Models", recursive=True):
    a = eal.load_asset(path)
    if isinstance(a, unreal.StaticMesh):
        b = a.get_bounding_box()
        lines.append("SM %s min=%s max=%s tris=%d" % (path, b.min, b.max, a.get_num_triangles(0)))
    elif isinstance(a, unreal.SkeletalMesh):
        b = a.get_bounds()
        lines.append("SK %s origin=%s extent=%s" % (path, b.origin, b.box_extent))
    elif isinstance(a, unreal.AnimSequence):
        lines.append("AN %s len=%.2f" % (path, a.get_play_length()))
open(os.path.join(HERE, "..", "Saved", "model_report.txt"), "w").write("\n".join(lines))
unreal.log("M2 import: report written")

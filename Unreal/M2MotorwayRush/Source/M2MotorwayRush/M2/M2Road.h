// M-2 Motorway Rush - the motorway, built from real OpenStreetMap/SRTM data.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "M2Road.generated.h"

class UProceduralMeshComponent;
class UInstancedStaticMeshComponent;
class UMaterialInterface;
class UMaterialInstanceDynamic;
class UStaticMesh;

/** Loads an asset once and keeps it in memory, so spawning cars/dogs never stalls on disk or reloads after GC. */
template <typename T>
T* M2Load(const TCHAR* Path)
{
	static TMap<FString, TWeakObjectPtr<UObject>> Cache;
	if (TWeakObjectPtr<UObject>* Hit = Cache.Find(Path)) if (Hit->IsValid()) return Cast<T>(Hit->Get());
	T* Obj = LoadObject<T>(nullptr, Path);
	if (Obj) { Obj->AddToRoot(); Cache.Add(Path, Obj); }
	return Obj;
}

/** A named point on the M-2 (interchange, service area, river...). Distances are real km. */
struct FM2Place
{
	float Km = 0.f;
	FString Type;
	FString Name;
};

/**
 * Road geometry shared by every system. Loaded once from Content/Data/m2_road.csv.
 * The real road is compressed 1:10 along its length (1 real km = 100 game metres), like the web game.
 * "S" is distance along the road in game centimetres; "X" is lateral offset in metres with the
 * web game's convention: x < 0 is the player's (northbound, left-hand traffic) carriageway.
 */
class FM2RoadData
{
public:
	static FM2RoadData& Get();

	bool IsLoaded() const { return Pos.Num() > 1; }
	double Length() const { return (Pos.Num() - 1) * StepCm; }

	/** Point on the road centre line + lateral offset (metres) + height above road (cm). */
	FVector Point(double S, double XMetres, double ZCm = 0.0) const;
	/** Unit forward direction at S. */
	FVector Forward(double S) const;
	FVector Right(double S) const;
	float Yaw(double S) const;
	FTransform Transform(double S, double XMetres, double ZCm = 0.0, bool bFacingBack = false) const;

	/** Projects a world location onto the road. Hint = last known S to keep it fast. */
	void Project(const FVector& World, double& OutS, double& OutXMetres, double HintS = -1.0) const;

	static double KmToS(double RealKm) { return RealKm * 100.0 * 100.0; }   // real km -> game cm
	static double SToKm(double S) { return S / (100.0 * 100.0); }

	const TArray<FM2Place>& GetPlaces() const { return Places; }
	const FM2Place* FindPlace(const FString& Contains) const;

	/** Speed limit in km/h at this point (real rules from the web game). */
	int32 SpeedLimitAt(double S) const;

	/** Service-area forecourt: half length (cm) and lateral extent (m). The left guardrail opens over it. */
	static constexpr double ServiceHalfCm = 7000.0;
	static constexpr double ServiceOuterX = -30.0;
	/** Centre S of the service area whose forecourt contains S (within Margin cm), or -1. */
	double ServiceCentreAt(double S, double MarginCm = 0) const;
	/** Centre S of the next service area after S, or -1. */
	double NextServiceAfter(double S) const;

	double StepCm = 250.0;

private:
	FM2RoadData();
	void Load();
	void BuildFallback();
	void Sample(double S, int32& I, double& T) const;

	TArray<FVector> Pos;
	TArray<float> Yaws;
	TArray<FM2Place> Places;
};

/** One streamed 200 m piece of motorway with its props. */
USTRUCT()
struct FM2RoadChunk
{
	GENERATED_BODY()

	int32 Index = -1;

	UPROPERTY()
	TObjectPtr<UProceduralMeshComponent> Mesh;

	UPROPERTY()
	TArray<TObjectPtr<UActorComponent>> Extras;
};

UCLASS()
class AM2Road : public AActor
{
	GENERATED_BODY()

public:
	AM2Road();

	virtual void Tick(float DeltaSeconds) override;
	virtual void BeginPlay() override;

	/** Builds every chunk around this S immediately (used at spawn). */
	void BuildAround(double S);

	/** Lit material helpers shared with traffic, police, dogs. */
	static UMaterialInstanceDynamic* MakeColorMaterial(UObject* Outer, const FLinearColor& Color, float Roughness = 0.6f, float Metallic = 0.f, float Emissive = 0.f);
	static UMaterialInstanceDynamic* MakeTexturedMaterial(UObject* Outer, const TCHAR* TexturePath, const FLinearColor& Tint, float Roughness = 0.8f);
	static UStaticMesh* Cube();
	static UStaticMesh* Cylinder();
	static UStaticMesh* Sphere();
	static UStaticMesh* Cone();

	/** Rotates/scales/offsets a downloaded model so its long side runs along +X with the given length,
	 *  centred, wheels on the ground. YawFix turns it (180 if it faces backwards). */
	static void FitToLength(USceneComponent* C, const FBox& Bounds, float LengthM, float YawFix = 0.f);

	static constexpr int32 SamplesPerChunk = 80;   // 80 x 2.5 m = 200 m

private:
	void BuildChunk(int32 ChunkIndex);
	void DestroyChunk(FM2RoadChunk& Chunk);
	void AddInstancedProps(FM2RoadChunk& Chunk, int32 ChunkIndex);
	void AddSigns(FM2RoadChunk& Chunk, double S0, double S1);
	void AddServiceArea(FM2RoadChunk& Chunk, double CentreS);
	void AddTollPlaza(FM2RoadChunk& Chunk, double S, const FString& Name);
	UInstancedStaticMeshComponent* NewISM(FM2RoadChunk& Chunk, UStaticMesh* Mesh, UMaterialInterface* Mat, bool bCollide);
	class UTextRenderComponent* NewText(FM2RoadChunk& Chunk, const FString& Text, const FTransform& Xf, float Size, const FColor& Color);
	void NewBox(FM2RoadChunk& Chunk, const FTransform& Xf, const FVector& SizeM, UMaterialInterface* Mat, bool bCollide);

	UPROPERTY()
	TMap<FString, TObjectPtr<UMaterialInstanceDynamic>> Mats;

	UPROPERTY()
	TArray<FM2RoadChunk> Chunks;

	int32 ChunksAhead = 10;
	int32 ChunksBehind = 3;
};

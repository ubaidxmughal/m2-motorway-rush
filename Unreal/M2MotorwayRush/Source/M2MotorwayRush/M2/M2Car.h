// M-2 Motorway Rush - AI cars on the motorway (traffic, oncoming, police, donkey carts).
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ProceduralMeshComponent.h"
#include "M2Car.generated.h"

class UBoxComponent;
class USkeletalMeshComponent;
class UStaticMeshComponent;
class UMaterialInstanceDynamic;
class UPointLightComponent;
class UAudioComponent;
class USceneComponent;

UENUM()
enum class EM2CarType : uint8
{
	Mehran, Alto, Cultus, Corolla, Civic, City, Fortuner, LandCruiser, Hilux, Bolan, Hiace,
	Coach, Truck, Tanker, Tractor, DonkeyCart, Police
};

struct FM2CarSpec
{
	float Width, Length, VMin, VMax, Accel, Headway;
	int32 MaxLane;
	bool bBig;
};

UCLASS()
class AM2Car : public AActor
{
	GENERATED_BODY()

public:
	AM2Car();

	static const FM2CarSpec& Spec(EM2CarType Type);

	/** Builds the visual model. Call right after spawning. */
	void Setup(EM2CarType InType, int32 Seed);

	/** Places the car at its road coordinates. */
	void ApplyRoadTransform(float DeltaSeconds);

	/** Switches to full rigid-body physics after a big hit: the car tumbles. */
	/** physical crash: the car keeps its own road velocity, then takes DeltaV (cm/s) applied at the hit point */
	void BecomeWreck(const FVector& DeltaV, const FVector& At = FVector::ZeroVector);
	/** a hit that doesn't wreck the car: shoved sideways (m/s), spun (deg/s) and slowed (m/s); the driver then recovers */
	void Knock(float LatSpeed, float YawRate, float SpeedLoss);
	/** crumple the body: panels within reach of WorldPoint are pushed along WorldDir; Strength ~ impact m/s */
	void Dent(const FVector& WorldPoint, const FVector& WorldDir, float Strength);

	void SetBraking(bool bOn);
	void SetIndicator(int32 Dir);   // -1 left, 0 off, +1 right

	/** Night: head and tail lamps glow. Applies to every car, now and spawned later. */
	static void SetNightAll(UWorld* World, bool bNight);
	static bool bNightMode;
	void ApplyNight();
	void SetBeacons(bool bOn);      // police lightbar
	void SetSiren(bool bOn, float Volume);

	virtual void Tick(float DeltaSeconds) override;

	// --- road state (written by the director) ---
	EM2CarType Type = EM2CarType::Corolla;
	double S = 0;           // cm along the road
	double X = 0;           // metres lateral
	float V = 0;            // m/s along the road (negative for oncoming)
	float VDesired = 25;
	float Accel = 0;
	int32 Lane = 1;
	int32 FromLane = 1;
	float LaneT = 1.f;      // lane change progress 0..1
	float LaneCooldown = 0;
	float NextDecision = 0;
	float Politeness = 0.3f;
	bool bOncoming = false;
	bool bWreck = false;
	float KnockX = 0, KnockVX = 0, KnockYaw = 0, KnockYawRate = 0, KnockTime = 0;
	float WreckTime = 0;
	bool bPassedPlayer = false;  // close-call bookkeeping
	int32 PlayerSide = 0;
	float HornCooldown = 0;
	bool bIsPolice = false;

	float Width() const { return Spec(Type).Width; }
	float Length() const { return Spec(Type).Length; }

	UPROPERTY(VisibleAnywhere)
	TObjectPtr<UBoxComponent> Box;

private:
	UStaticMeshComponent* AddPart(UStaticMesh* Mesh, const FVector& LocM, const FVector& SizeM, UMaterialInstanceDynamic* Mat, const FRotator& Rot = FRotator::ZeroRotator, USceneComponent* Parent = nullptr);
	void AddWheels(float LengthM, float WidthM, float Radius, int32 Axles, float RearOffset = 0.f);
	void BuildTruck(FRandomStream& Rng, bool bTanker);
	void BuildCoach(FRandomStream& Rng);
	void BuildTractor(FRandomStream& Rng);
	void BuildDonkeyCart(FRandomStream& Rng);
	void BuildSkeletal(const TCHAR* MeshPath, float LengthM, const FLinearColor& Paint);
	bool BuildModel(const TCHAR* Name, float LengthM, float YawFix = 0.f);
	/** The browser game's tuned models (SourceAssets/Models/web): face -X after fitting, paint tinted by material name. */
	bool BuildWebModel(const TCHAR* Key, float LengthM, const TCHAR* PaintToken, const FLinearColor& Paint);

	UPROPERTY()
	TObjectPtr<USceneComponent> Visual;

	UPROPERTY()
	TObjectPtr<USkeletalMeshComponent> Skel;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> BrakeMat;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> HeadMat;

	bool bBrakeOn = false;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> IndL;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> IndR;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> BeaconRed;

	UPROPERTY()
	TObjectPtr<UMaterialInstanceDynamic> BeaconBlue;

	UPROPERTY()
	TObjectPtr<UPointLightComponent> LightRed;

	UPROPERTY()
	TObjectPtr<UPointLightComponent> LightBlue;

	UPROPERTY()
	TObjectPtr<UAudioComponent> Siren;

	UPROPERTY()
	TArray<TObjectPtr<USceneComponent>> Legs;

	int32 IndicatorDir = 0;
	bool bBeacons = false;
	float Clock = 0;

	// lamps: thin glows on the model's own front / rear faces, shown only while lit (no grey boxes by day)
	UPROPERTY() TArray<TObjectPtr<class UStaticMeshComponent>> HeadParts;
	UPROPERTY() TArray<TObjectPtr<class UStaticMeshComponent>> BrakeParts;
	UPROPERTY() TArray<TObjectPtr<class UStaticMeshComponent>> IndLParts;
	UPROPERTY() TArray<TObjectPtr<class UStaticMeshComponent>> IndRParts;
	bool bBrakeLit = false;
	UPROPERTY() TObjectPtr<class UStaticMeshComponent> BodyMesh;
	UPROPERTY() TObjectPtr<class UProceduralMeshComponent> DentMesh;
	struct FDentSection { TArray<FVector> V, N; TArray<int32> T; TArray<FVector2D> UV; TArray<FProcMeshTangent> Tan; };
	TArray<FDentSection> DentSections;
	/** rips the crumpled triangles near P (mesh space) off the body as a flying physics panel */
	void TearPanel(const FVector& P, float Radius, const FVector& PushDirWorld, float Strength);
	TArray<uint8> GlassBroken;
	void UpdateLampVisibility(bool bIndL, bool bIndR);
};

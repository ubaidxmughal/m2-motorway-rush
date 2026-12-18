// M-2 Motorway Rush - AI cars on the motorway (traffic, oncoming, police, donkey carts).
#include "M2Car.h"
#include "PhysicalMaterials/PhysicalMaterial.h"
#include "ProceduralMeshComponent.h"
#include "KismetProceduralMeshLibrary.h"
#include "EngineUtils.h"
#include "M2Road.h"
#include "M2Animal.h"
#include "Components/BoxComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/AudioComponent.h"
#include "Components/TextRenderComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Sound/SoundBase.h"

static const FM2CarSpec GSpecs[] = {
	//  w     l     vmin vmax  a    T   maxLane big
	{ 1.40f, 3.30f, 21, 28, 1.3f, 1.4f, 2, false }, // Mehran
	{ 1.48f, 3.40f, 22, 29, 1.4f, 1.4f, 2, false }, // Alto
	{ 1.60f, 3.70f, 23, 30, 1.5f, 1.3f, 2, false }, // Cultus
	{ 1.78f, 4.60f, 25, 33, 1.8f, 1.2f, 2, false }, // Corolla
	{ 1.80f, 4.65f, 27, 36, 2.0f, 1.1f, 2, false }, // Civic
	{ 1.70f, 4.45f, 25, 32, 1.7f, 1.2f, 2, false }, // City
	{ 1.86f, 4.80f, 27, 34, 1.8f, 1.2f, 2, false }, // Fortuner
	{ 1.98f, 4.98f, 29, 37, 2.0f, 1.1f, 2, false }, // LandCruiser
	{ 1.84f, 5.30f, 22, 29, 1.4f, 1.4f, 1, false }, // Hilux
	{ 1.40f, 3.35f, 18, 24, 1.1f, 1.5f, 1, false }, // Bolan
	{ 1.70f, 4.85f, 22, 28, 1.3f, 1.4f, 1, false }, // Hiace
	{ 2.50f, 12.0f, 24, 28, 1.0f, 1.5f, 1, true },  // Coach
	{ 2.50f, 9.20f, 16, 21, 0.7f, 1.8f, 1, true },  // Truck
	{ 2.50f, 10.0f, 16, 20, 0.6f, 1.9f, 0, true },  // Tanker
	{ 1.75f, 3.10f, 7, 9, 0.6f, 1.6f, 0, true },    // Tractor
	{ 1.60f, 4.40f, 3, 3.2f, 0.5f, 2.0f, 0, true }, // DonkeyCart
	{ 1.78f, 4.60f, 30, 34, 2.0f, 1.3f, 2, false }, // Police
};

const FM2CarSpec& AM2Car::Spec(EM2CarType T) { return GSpecs[(int32)T]; }

AM2Car::AM2Car()
{
	PrimaryActorTick.bCanEverTick = true;
	Box = CreateDefaultSubobject<UBoxComponent>(TEXT("Box"));
	Box->SetCollisionProfileName(TEXT("BlockAll"));
	Box->SetMobility(EComponentMobility::Movable);
	Box->SetSimulatePhysics(false);
	Box->SetNotifyRigidBodyCollision(true);
	RootComponent = Box;
	Visual = CreateDefaultSubobject<USceneComponent>(TEXT("Visual"));
	Visual->SetupAttachment(Box);
}

UStaticMeshComponent* AM2Car::AddPart(UStaticMesh* Mesh, const FVector& LocM, const FVector& SizeM, UMaterialInstanceDynamic* Mat, const FRotator& Rot, USceneComponent* Parent)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->SetStaticMesh(Mesh);
	C->SetMaterial(0, Mat);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	C->SetupAttachment(Parent ? Parent : Visual.Get());
	C->RegisterComponent();
	C->SetRelativeLocation(LocM * 100.0);
	C->SetRelativeRotation(Rot);
	C->SetRelativeScale3D(SizeM);
	return C;
}

void AM2Car::AddWheels(float L, float W, float Rad, int32 Axles, float RearOffset)
{
	UMaterialInstanceDynamic* Tyre = AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.02f, 0.02f), 0.9f);
	UMaterialInstanceDynamic* Hub = AM2Road::MakeColorMaterial(this, FLinearColor(0.6f, 0.6f, 0.6f), 0.3f, 1.f);
	for (int32 a = 0; a < Axles; ++a)
	{
		const float Xa = (a == 0) ? L * 0.5f - Rad * 1.6f : -L * 0.5f + Rad * 1.5f + RearOffset + (a - 1) * Rad * 2.3f;
		for (float Side : { -1.f, 1.f })
		{
			AddPart(AM2Road::Cylinder(), FVector(Xa, Side * (W * 0.5f - 0.12f), Rad), FVector(Rad * 2, Rad * 2, 0.3f), Tyre, FRotator(0, 0, 90));
			AddPart(AM2Road::Cylinder(), FVector(Xa, Side * (W * 0.5f - 0.02f), Rad), FVector(Rad * 1.1f, Rad * 1.1f, 0.12f), Hub, FRotator(0, 0, 90));
		}
	}
}

void AM2Car::BuildSkeletal(const TCHAR* MeshPath, float LengthM, const FLinearColor& Paint)
{
	USkeletalMesh* Mesh = M2Load<USkeletalMesh>(MeshPath);
	if (!Mesh) return;
	Skel = NewObject<USkeletalMeshComponent>(this);
	Skel->SetSkeletalMesh(Mesh);
	Skel->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Skel->SetAnimationMode(EAnimationMode::AnimationSingleNode);
	Skel->SetupAttachment(Visual);
	Skel->RegisterComponent();
	const FBoxSphereBounds B = Mesh->GetBounds();
	const float Scale = (LengthM * 100.f) / FMath::Max(1.f, (float)B.BoxExtent.X * 2.f);
	Skel->SetRelativeScale3D(FVector(Scale));
	Skel->SetRelativeLocation(FVector(-B.Origin.X * Scale, -B.Origin.Y * Scale, -(B.Origin.Z - B.BoxExtent.Z) * Scale));

	// repaint the body
	for (int32 i = 0; i < Skel->GetNumMaterials(); ++i)
	{
		UMaterialInterface* M = Skel->GetMaterial(i);
		const FString N = M ? M->GetName() : FString();
		if (N.Contains(TEXT("Body")) || N.Contains(TEXT("Main")) || N.Contains(TEXT("Paint")))
		{
			UMaterialInstanceDynamic* D = Skel->CreateDynamicMaterialInstance(i);
			for (const TCHAR* P : { TEXT("Color"), TEXT("BaseColor"), TEXT("Base Color"), TEXT("Paint Color"), TEXT("PaintColor"), TEXT("Body Color"), TEXT("BodyColor"), TEXT("Tint"), TEXT("Albedo") })
				D->SetVectorParameterValue(P, Paint);
		}
	}
}

bool AM2Car::BuildModel(const TCHAR* Name, float LengthM, float YawFix)
{
	UStaticMesh* Mesh = M2Load<UStaticMesh>(*FString::Printf(TEXT("/Game/M2/Models/%s/%s.%s"), Name, Name, Name));
	if (!Mesh) return false;
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->bDisallowNanite = true;   // these models have see-through glass, which Nanite can't draw
	C->SetStaticMesh(Mesh);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	C->SetupAttachment(Visual);
	C->RegisterComponent();
	AM2Road::FitToLength(C, Mesh->GetBoundingBox(), LengthM, YawFix);
	return true;
}

bool AM2Car::BuildWebModel(const TCHAR* Key, float LengthM, const TCHAR* PaintToken, const FLinearColor& Paint)
{
	UStaticMesh* Mesh = M2Load<UStaticMesh>(*FString::Printf(TEXT("/Game/M2/Models/web/%s/%s.%s"), Key, Key, Key));
	if (!Mesh) return false;
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->bDisallowNanite = true;
	C->SetStaticMesh(Mesh);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	C->SetupAttachment(Visual);
	C->RegisterComponent();
	// converted models face -Z in glTF = -Y in Unreal; after FitToLength's turn that is -X, so turn them round
	AM2Road::FitToLength(C, Mesh->GetBoundingBox(), LengthM, 180.f);
	BodyMesh = C;
	if (PaintToken)
	{
		const FString Token = FString(PaintToken).ToLower();
		for (int32 i = 0; i < C->GetNumMaterials(); ++i)
		{
			UMaterialInterface* M = C->GetMaterial(i);
			if (!M || !M->GetName().ToLower().Contains(Token)) continue;
			if (UMaterialInstanceDynamic* D = C->CreateDynamicMaterialInstance(i))
				for (const TCHAR* P : { TEXT("BaseColorFactor"), TEXT("BaseColor"), TEXT("Color") })
					D->SetVectorParameterValue(P, Paint);
		}
	}
	return true;
}

void AM2Car::BuildTruck(FRandomStream& Rng, bool bTanker)
{
	const FM2CarSpec& Sp = Spec(Type);
	const float L = Sp.Length, W = Sp.Width;
	// Pakistani "jingle truck": painted cab with a tall decorated crown, wooden cargo body
	const FLinearColor Palette[] = { {0.9f,0.1f,0.05f}, {0.05f,0.35f,0.9f}, {0.95f,0.6f,0.02f}, {0.05f,0.6f,0.2f}, {0.7f,0.05f,0.5f}, {0.95f,0.85f,0.1f} };
	auto Pick = [&]() { return Palette[Rng.RandRange(0, 5)]; };
	UMaterialInstanceDynamic* Cab = AM2Road::MakeColorMaterial(this, Pick(), 0.35f, 0.2f);
	UMaterialInstanceDynamic* Crown = AM2Road::MakeColorMaterial(this, Pick(), 0.3f, 0.6f, 0.15f);
	UMaterialInstanceDynamic* Wood = AM2Road::MakeColorMaterial(this, FLinearColor(0.35f, 0.18f, 0.07f), 0.8f);
	UMaterialInstanceDynamic* Glass = AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.03f, 0.04f), 0.05f, 0.5f);
	UMaterialInstanceDynamic* Chassis = AM2Road::MakeColorMaterial(this, FLinearColor(0.03f, 0.03f, 0.03f), 0.7f);

	const float CabL = 2.2f;
	const float FrontX = L * 0.5f;
	AddPart(AM2Road::Cube(), FVector(0, 0, 0.75f), FVector(L, W * 0.8f, 0.35f), Chassis);
	AddPart(AM2Road::Cube(), FVector(FrontX - CabL * 0.5f, 0, 1.75f), FVector(CabL, W, 1.7f), Cab);
	AddPart(AM2Road::Cube(), FVector(FrontX - 0.05f, 0, 2.05f), FVector(0.08f, W * 0.85f, 0.75f), Glass);
	AddPart(AM2Road::Cube(), FVector(FrontX - CabL * 0.45f, 0, 2.95f), FVector(CabL * 1.05f, W * 1.02f, 0.7f), Crown);   // decorated crown
	for (int32 k = 0; k < 5; ++k)   // colourful bands
		AddPart(AM2Road::Cube(), FVector(FrontX + 0.01f, (k - 2) * W * 0.18f, 2.95f), FVector(0.06f, W * 0.12f, 0.55f), AM2Road::MakeColorMaterial(this, Pick(), 0.3f, 0.5f, 0.3f));
	const float BodyL = L - CabL - 0.3f;
	const float BodyX = FrontX - CabL - 0.3f - BodyL * 0.5f;
	if (bTanker)
	{
		UMaterialInstanceDynamic* Tank = AM2Road::MakeColorMaterial(this, FLinearColor(0.8f, 0.8f, 0.82f), 0.25f, 0.9f);
		AddPart(AM2Road::Cylinder(), FVector(BodyX, 0, 2.0f), FVector(W * 0.95f, W * 0.95f, BodyL), Tank, FRotator(90, 0, 0));
		AddPart(AM2Road::Cube(), FVector(BodyX, 0, 2.0f), FVector(BodyL * 0.6f, 0.05f, 0.4f), AM2Road::MakeColorMaterial(this, FLinearColor(0.9f, 0.4f, 0.0f), 0.4f), FRotator::ZeroRotator);
	}
	else
	{
		AddPart(AM2Road::Cube(), FVector(BodyX, 0, 1.05f), FVector(BodyL, W, 0.25f), Wood);
		for (float Side : { -1.f, 1.f })
		{
			AddPart(AM2Road::Cube(), FVector(BodyX, Side * W * 0.48f, 2.1f), FVector(BodyL, 0.08f, 1.9f), Wood);
			for (int32 k = 0; k < 6; ++k)
				AddPart(AM2Road::Cube(), FVector(BodyX - BodyL * 0.5f + (k + 0.5f) * BodyL / 6, Side * W * 0.5f, 2.1f), FVector(BodyL / 7, 0.02f, 1.6f), AM2Road::MakeColorMaterial(this, Pick(), 0.35f, 0.3f, 0.1f));
		}
		AddPart(AM2Road::Cube(), FVector(BodyX - BodyL * 0.5f, 0, 2.1f), FVector(0.08f, W, 1.9f), Wood);
		AddPart(AM2Road::Cube(), FVector(BodyX, 0, 3.2f), FVector(BodyL * 0.95f, W * 0.95f, 0.5f), AM2Road::MakeColorMaterial(this, FLinearColor(0.25f, 0.3f, 0.2f), 0.9f));   // tarp-covered load
	}
	AddWheels(L, W, 0.5f, 3);
}

void AM2Car::BuildCoach(FRandomStream& Rng)
{
	const FM2CarSpec& Sp = Spec(Type);
	const float L = Sp.Length, W = Sp.Width;
	const bool bBlue = Rng.FRand() < 0.6f;
	UMaterialInstanceDynamic* Body = AM2Road::MakeColorMaterial(this, FLinearColor(0.85f, 0.86f, 0.88f), 0.3f, 0.3f);
	UMaterialInstanceDynamic* Stripe = AM2Road::MakeColorMaterial(this, bBlue ? FLinearColor(0.02f, 0.15f, 0.6f) : FLinearColor(0.7f, 0.05f, 0.05f), 0.3f, 0.3f);
	UMaterialInstanceDynamic* Glass = AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.03f, 0.05f), 0.05f, 0.6f);
	AddPart(AM2Road::Cube(), FVector(0, 0, 1.95f), FVector(L, W, 2.9f), Body);
	AddPart(AM2Road::Cube(), FVector(0, 0, 2.55f), FVector(L * 0.92f, W * 1.01f, 0.9f), Glass);
	AddPart(AM2Road::Cube(), FVector(L * 0.5f + 0.01f, 0, 2.4f), FVector(0.05f, W * 0.9f, 1.3f), Glass);
	AddPart(AM2Road::Cube(), FVector(0, 0, 1.3f), FVector(L * 1.002f, W * 1.01f, 0.35f), Stripe);
	AddWheels(L, W, 0.5f, 3, 1.2f);
}

void AM2Car::BuildTractor(FRandomStream& Rng)
{
	UMaterialInstanceDynamic* Red = AM2Road::MakeColorMaterial(this, Rng.FRand() < 0.5f ? FLinearColor(0.7f, 0.05f, 0.03f) : FLinearColor(0.1f, 0.25f, 0.6f), 0.4f, 0.3f);
	UMaterialInstanceDynamic* Tyre = AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.02f, 0.02f), 0.9f);
	UMaterialInstanceDynamic* Wood = AM2Road::MakeColorMaterial(this, FLinearColor(0.4f, 0.25f, 0.1f), 0.8f);
	AddPart(AM2Road::Cube(), FVector(0.6f, 0, 1.1f), FVector(1.8f, 0.8f, 0.8f), Red);
	AddPart(AM2Road::Cylinder(), FVector(0.9f, 0, 1.9f), FVector(0.1f, 0.1f, 0.9f), Tyre);   // exhaust
	AddPart(AM2Road::Cube(), FVector(-0.3f, 0, 1.6f), FVector(0.4f, 0.5f, 0.6f), Tyre);    // seat
	for (float Side : { -1.f, 1.f })
	{
		AddPart(AM2Road::Cylinder(), FVector(-0.4f, Side * 0.75f, 0.7f), FVector(1.4f, 1.4f, 0.4f), Tyre, FRotator(0, 0, 90));
		AddPart(AM2Road::Cylinder(), FVector(1.3f, Side * 0.6f, 0.4f), FVector(0.8f, 0.8f, 0.25f), Tyre, FRotator(0, 0, 90));
	}
	// trolley full of sugarcane
	AddPart(AM2Road::Cube(), FVector(-3.0f, 0, 1.2f), FVector(2.8f, 1.9f, 0.9f), Wood);
	AddPart(AM2Road::Cube(), FVector(-3.0f, 0, 2.0f), FVector(2.8f, 2.1f, 0.9f), AM2Road::MakeColorMaterial(this, FLinearColor(0.35f, 0.45f, 0.12f), 0.9f));
	for (float Side : { -1.f, 1.f })
		AddPart(AM2Road::Cylinder(), FVector(-3.0f, Side * 0.95f, 0.45f), FVector(0.9f, 0.9f, 0.25f), Tyre, FRotator(0, 0, 90));
}

void AM2Car::BuildDonkeyCart(FRandomStream& Rng)
{
	UMaterialInstanceDynamic* Wood = AM2Road::MakeColorMaterial(this, FLinearColor(0.45f, 0.28f, 0.12f), 0.8f);
	UMaterialInstanceDynamic* Tyre = AM2Road::MakeColorMaterial(this, FLinearColor(0.03f, 0.03f, 0.03f), 0.9f);
	UMaterialInstanceDynamic* Cloth = AM2Road::MakeColorMaterial(this, FLinearColor(0.8f, 0.75f, 0.65f), 0.9f);
	AddPart(AM2Road::Cube(), FVector(-0.9f, 0, 0.75f), FVector(2.2f, 1.4f, 0.12f), Wood);
	for (float Side : { -1.f, 1.f })
	{
		AddPart(AM2Road::Cylinder(), FVector(-1.0f, Side * 0.75f, 0.45f), FVector(0.9f, 0.9f, 0.12f), Tyre, FRotator(0, 0, 90));
		AddPart(AM2Road::Cube(), FVector(0.6f, Side * 0.35f, 0.8f), FVector(1.6f, 0.06f, 0.06f), Wood);   // shafts
	}
	AddPart(AM2Road::Cube(), FVector(-1.2f, 0, 1.0f), FVector(1.2f, 1.2f, 0.45f), Cloth);   // load of sacks
	// driver
	AddPart(AM2Road::Cube(), FVector(-0.2f, 0, 1.2f), FVector(0.35f, 0.4f, 0.7f), AM2Road::MakeColorMaterial(this, FLinearColor(0.9f, 0.9f, 0.85f), 0.9f));
	AddPart(AM2Road::Sphere(), FVector(-0.2f, 0, 1.7f), FVector(0.22f), AM2Road::MakeColorMaterial(this, FLinearColor(0.45f, 0.3f, 0.2f), 0.7f));
	// donkey
	USceneComponent* Donkey = NewObject<USceneComponent>(this);
	Donkey->SetupAttachment(Visual);
	Donkey->RegisterComponent();
	Donkey->SetRelativeLocation(FVector(140, 0, 0));
	AM2Animal::BuildQuadruped(this, Donkey, 1.7f, FLinearColor(0.35f, 0.32f, 0.3f), true, Legs);
}

void AM2Car::Setup(EM2CarType InType, int32 Seed)
{
	Type = InType;
	FRandomStream Rng(Seed);
	const FM2CarSpec& Sp = Spec(Type);
	bIsPolice = Type == EM2CarType::Police;
	const float H = Sp.bBig && Type != EM2CarType::Tractor && Type != EM2CarType::DonkeyCart ? 3.6f : 1.5f;
	Box->SetBoxExtent(FVector(Sp.Length * 50.f, Sp.Width * 50.f, H * 50.f));
	Visual->SetRelativeLocation(FVector(0, 0, -H * 50.f));

	const FLinearColor Paints[] = { {0.8f,0.8f,0.8f}, {0.9f,0.9f,0.9f}, {0.05f,0.05f,0.05f}, {0.4f,0.42f,0.45f}, {0.6f,0.02f,0.02f}, {0.02f,0.08f,0.35f}, {0.5f,0.5f,0.52f}, {0.25f,0.18f,0.1f} };
	const FLinearColor Paint = Paints[Rng.RandRange(0, 7)];
	// downloaded models first (yaw fixes per model: which way the artist's car faces)
	bool bModel = false;
	switch (Type)
	{
	// the browser game's tuned models first, then the Sketchfab downloads, then the block-built bodies
	case EM2CarType::Mehran: bModel = BuildWebModel(TEXT("mehran_hd"), Sp.Length, TEXT("primary"), Paint) || BuildModel(TEXT("mehran"), Sp.Length, 180.f); break;
	case EM2CarType::Alto: bModel = BuildWebModel(TEXT("alto"), Sp.Length, nullptr, Paint) || BuildModel(TEXT("alto"), Sp.Length, 180.f); break;
	case EM2CarType::Cultus: bModel = BuildWebModel(TEXT("cultus"), Sp.Length, TEXT("body_d2"), Paint) || BuildModel(TEXT("alto"), Sp.Length, 180.f); break;
	case EM2CarType::Corolla: bModel = BuildWebModel(TEXT("corolla_hd"), Sp.Length, TEXT("body"), Paint) || BuildModel(TEXT("corolla"), Sp.Length); break;
	case EM2CarType::City: bModel = BuildWebModel(TEXT("city"), Sp.Length, TEXT("body"), Paint) || BuildModel(TEXT("corolla"), Sp.Length); break;
	case EM2CarType::Civic: bModel = BuildWebModel(TEXT("civic"), Sp.Length, TEXT("carpaint"), Paint) || BuildModel(TEXT("civic"), Sp.Length); break;
	case EM2CarType::Police: bModel = BuildModel(TEXT("police"), Sp.Length); break;
	case EM2CarType::Coach: bModel = BuildWebModel(TEXT("coach"), Sp.Length, nullptr, Paint); break;
	case EM2CarType::Truck: bModel = BuildWebModel(TEXT("truck"), Sp.Length, nullptr, Paint) || BuildModel(TEXT("truck_bedford"), Sp.Length); break;
	case EM2CarType::Tanker: bModel = BuildWebModel(TEXT("tanker"), Sp.Length, TEXT("body"), Paint); break;
	case EM2CarType::Hilux: bModel = BuildWebModel(TEXT("hilux"), Sp.Length, TEXT("prim_env"), Paint); break;
	case EM2CarType::Fortuner: bModel = BuildWebModel(TEXT("fortuner"), Sp.Length, nullptr, Paint); break;
	case EM2CarType::LandCruiser: bModel = BuildWebModel(TEXT("landcruiser_hd"), Sp.Length, TEXT("body"), Paint); break;
	case EM2CarType::Bolan: case EM2CarType::Hiace: bModel = BuildWebModel(TEXT("bolan"), Sp.Length, TEXT("s_boya"), Paint); break;
	default: break;
	}
	if (!bModel)
	switch (Type)
	{
	case EM2CarType::Truck: BuildTruck(Rng, false); break;
	case EM2CarType::Tanker: BuildTruck(Rng, true); break;
	case EM2CarType::Coach: BuildCoach(Rng); break;
	case EM2CarType::Tractor: BuildTractor(Rng); break;
	case EM2CarType::DonkeyCart: BuildDonkeyCart(Rng); break;
	case EM2CarType::Fortuner: case EM2CarType::LandCruiser: case EM2CarType::Hilux: case EM2CarType::Hiace: case EM2CarType::Bolan:
		BuildSkeletal(TEXT("/Game/Vehicles/OffroadCar/SKM_Offroad.SKM_Offroad"), Sp.Length, Paint);
		break;
	case EM2CarType::Police:
		BuildSkeletal(TEXT("/Game/Vehicles/SportsCar/SKM_SportsCar.SKM_SportsCar"), Sp.Length, FLinearColor(0.92f, 0.92f, 0.95f));
		break;
	default:
		BuildSkeletal(TEXT("/Game/Vehicles/SportsCar/SKM_SportsCar.SKM_SportsCar"), Sp.Length, Paint);
		break;
	}

	// tail lights / indicators: placed on the model's real front and rear faces (its bounds), not the spec box
	const float L = Sp.Length, W = Sp.Width;
	FBox VB(ForceInit);
	{
		const FTransform ToActor = GetActorTransform().Inverse();
		TArray<USceneComponent*> Kids;
		Visual->GetChildrenComponents(true, Kids);
		for (USceneComponent* K : Kids)
			if (UPrimitiveComponent* P = Cast<UPrimitiveComponent>(K)) VB += P->CalcBounds(P->GetComponentTransform() * ToActor).GetBox();
	}
	if (!VB.IsValid) VB = FBox(FVector(-L * 50.f, -W * 50.f, 0), FVector(L * 50.f, W * 50.f, 150.f));
	const float Fx = VB.Max.X / 100.f + 0.004f, Rx = VB.Min.X / 100.f - 0.004f;
	const float Hw = FMath::Min(VB.Max.Y, -VB.Min.Y) / 100.f;
	const float Gz = VB.Min.Z / 100.f, Ht = (VB.Max.Z - VB.Min.Z) / 100.f;
	const float HeadZ = Gz + Ht * (Sp.bBig ? 0.28f : 0.42f), TailZ = Gz + Ht * (Sp.bBig ? 0.22f : 0.52f);
	BrakeMat = AM2Road::MakeColorMaterial(this, FLinearColor(0.6f, 0.0f, 0.0f), 0.3f, 0.f, 25.f);
	HeadMat = AM2Road::MakeColorMaterial(this, FLinearColor(1.0f, 0.95f, 0.85f), 0.3f, 0.f, 60.f);
	IndL = AM2Road::MakeColorMaterial(this, FLinearColor(1.0f, 0.45f, 0.0f), 0.3f, 0.f, 30.f);
	IndR = AM2Road::MakeColorMaterial(this, FLinearColor(1.0f, 0.45f, 0.0f), 0.3f, 0.f, 30.f);
	if (Type != EM2CarType::DonkeyCart)
	{
		for (float Side : { -1.f, 1.f })
		{
			BrakeParts.Add(AddPart(AM2Road::Cube(), FVector(Rx, Side * (Hw - 0.22f), TailZ), FVector(0.004f, 0.2f, 0.075f), BrakeMat));
			(Side < 0 ? IndLParts : IndRParts).Add(AddPart(AM2Road::Cube(), FVector(Rx, Side * (Hw - 0.07f), TailZ), FVector(0.004f, 0.06f, 0.06f), Side < 0 ? IndL : IndR));
			(Side < 0 ? IndLParts : IndRParts).Add(AddPart(AM2Road::Cube(), FVector(Fx, Side * (Hw - 0.07f), HeadZ), FVector(0.004f, 0.06f, 0.05f), Side < 0 ? IndL : IndR));
			HeadParts.Add(AddPart(AM2Road::Cube(), FVector(Fx, Side * (Hw - 0.3f), HeadZ), FVector(0.004f, 0.2f, 0.075f), HeadMat));
		}
		for (auto* Arr : { &HeadParts, &BrakeParts, &IndLParts, &IndRParts })
			for (UStaticMeshComponent* P : *Arr) { P->SetCastShadow(false); P->SetVisibility(false); }
	}

	ApplyNight();

	if (bIsPolice)
	{
		// NH&MP lightbar + livery
		BeaconRed = AM2Road::MakeColorMaterial(this, FLinearColor(0.8f, 0.0f, 0.0f), 0.2f, 0.f, 0.f);
		BeaconBlue = AM2Road::MakeColorMaterial(this, FLinearColor(0.0f, 0.1f, 0.9f), 0.2f, 0.f, 0.f);
		AddPart(AM2Road::Cube(), FVector(-0.2f, 0, 1.38f), FVector(0.3f, 1.2f, 0.12f), AM2Road::MakeColorMaterial(this, FLinearColor(0.05f, 0.05f, 0.05f), 0.4f));
		AddPart(AM2Road::Cube(), FVector(-0.2f, -0.32f, 1.47f), FVector(0.28f, 0.55f, 0.12f), BeaconRed);
		AddPart(AM2Road::Cube(), FVector(-0.2f, 0.32f, 1.47f), FVector(0.28f, 0.55f, 0.12f), BeaconBlue);
		for (float Side : { -1.f, 1.f })
		{
			AddPart(AM2Road::Cube(), FVector(0, Side * (W * 0.5f + 0.01f), 0.62f), FVector(L * 0.85f, 0.02f, 0.14f), AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.25f, 0.1f), 0.3f));
			UTextRenderComponent* T = NewObject<UTextRenderComponent>(this);
			T->SetupAttachment(Visual);
			T->RegisterComponent();
			T->SetText(FText::FromString(TEXT("MOTORWAY POLICE")));
			T->SetWorldSize(18);
			T->SetHorizontalAlignment(EHTA_Center);
			T->SetTextRenderColor(FColor(10, 60, 30));
			T->SetRelativeLocation(FVector(0, Side * (W * 50.f + 3.f), 85));
			T->SetRelativeRotation(FRotator(0, Side < 0 ? 90.f : -90.f, 0));
		}
		LightRed = NewObject<UPointLightComponent>(this);
		LightRed->SetupAttachment(Visual);
		LightRed->RegisterComponent();
		LightRed->SetRelativeLocation(FVector(-20, -40, 170));
		LightRed->SetLightColor(FLinearColor(1, 0.05f, 0.05f));
		LightRed->SetAttenuationRadius(1800);
		LightRed->SetCastShadows(false);
		LightRed->SetIntensity(0);
		LightBlue = NewObject<UPointLightComponent>(this);
		LightBlue->SetupAttachment(Visual);
		LightBlue->RegisterComponent();
		LightBlue->SetRelativeLocation(FVector(-20, 40, 170));
		LightBlue->SetLightColor(FLinearColor(0.1f, 0.2f, 1));
		LightBlue->SetAttenuationRadius(1800);
		LightBlue->SetCastShadows(false);
		LightBlue->SetIntensity(0);

		Siren = NewObject<UAudioComponent>(this);
		Siren->SetupAttachment(Box);
		Siren->bAutoActivate = false;
		Siren->RegisterComponent();
		Siren->SetSound(M2Load<USoundBase>(TEXT("/Game/M2/Audio/siren.siren")));
	}
}

void AM2Car::ApplyRoadTransform(float DeltaSeconds)
{
	if (bWreck) return;
	const FM2RoadData& R = FM2RoadData::Get();
	const float H = Box->GetUnscaledBoxExtent().Z;
	// knocked: slide sideways and spin, then the driver steers back into the lane
	if (KnockTime > 0.f || FMath::Abs(KnockX) > 0.01f || FMath::Abs(KnockYaw) > 0.2f)
	{
		const float Dt = FMath::Min(DeltaSeconds, 0.05f);
		KnockTime = FMath::Max(0.f, KnockTime - Dt);
		KnockX += KnockVX * Dt;
		KnockVX *= FMath::Exp(-2.2f * Dt);
		KnockYaw += KnockYawRate * Dt;
		KnockYawRate *= FMath::Exp(-2.8f * Dt);
		KnockYaw = FMath::Clamp(KnockYaw, -75.f, 75.f);
		if (KnockTime < 1.6f)   // recovering
		{
			KnockYaw = FMath::FInterpTo(KnockYaw, 0.f, Dt, 1.6f);
			KnockX = FMath::FInterpTo(KnockX, 0.f, Dt, 0.7f);
		}
		if (KnockTime <= 0.f && FMath::Abs(KnockYaw) < 0.3f) { KnockYaw = KnockYawRate = KnockVX = 0.f; SetBraking(false); }
	}
	FVector Fwd = R.Forward(S);
	if (bOncoming) Fwd = -Fwd;
	// yaw into the lane change
	static const float LaneW = 3.6f;
	float Steer = 0.f;
	if (LaneT < 1.f && FMath::Abs(V) > 1.f)
	{
		const float LatSpeed = (Lane - FromLane) * LaneW / 3.0f * FMath::Sin(LaneT * PI) * 1.57f;
		Steer = FMath::RadiansToDegrees(FMath::Atan2(LatSpeed, FMath::Abs(V))) * (bOncoming ? -1.f : 1.f);
	}
	FRotator Rot = FRotationMatrix::MakeFromX(Fwd).Rotator();
	Rot.Yaw += Steer + KnockYaw;
	SetActorLocationAndRotation(R.Point(S, X + KnockX, H), Rot, false, nullptr, ETeleportType::None);
}

void AM2Car::UpdateLampVisibility(bool bL, bool bR)
{
	for (UStaticMeshComponent* P : IndLParts) if (P && P->IsVisible() != bL) P->SetVisibility(bL);
	for (UStaticMeshComponent* P : IndRParts) if (P && P->IsVisible() != bR) P->SetVisibility(bR);
}

void AM2Car::Dent(const FVector& WorldPoint, const FVector& WorldDir, float Strength)
{
	if (!BodyMesh || !BodyMesh->GetStaticMesh()) return;
	UStaticMesh* SM = BodyMesh->GetStaticMesh();
	if (!DentMesh)
	{
		const FStaticMeshRenderData* RD = SM->GetRenderData();
		if (!RD || RD->LODResources.Num() == 0) return;
		DentMesh = NewObject<UProceduralMeshComponent>(this);
		DentMesh->SetupAttachment(Visual);
		DentMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		DentMesh->bUseAsyncCooking = true;
		DentMesh->RegisterComponent();
		DentMesh->SetRelativeTransform(BodyMesh->GetRelativeTransform());
		const int32 NumSec = RD->LODResources[0].Sections.Num();
		DentSections.SetNum(NumSec);
		GlassBroken.SetNumZeroed(NumSec);
		for (int32 i = 0; i < NumSec; ++i)
		{
			FDentSection& D = DentSections[i];
			UKismetProceduralMeshLibrary::GetSectionFromStaticMesh(SM, 0, i, D.V, D.T, D.N, D.UV, D.Tan);
			DentMesh->CreateMeshSection(i, D.V, D.T, D.N, D.UV, TArray<FColor>(), D.Tan, false);
			DentMesh->SetMaterial(i, BodyMesh->GetMaterial(RD->LODResources[0].Sections[i].MaterialIndex));
		}
		BodyMesh->SetVisibility(false);
	}
	const FTransform& CT = DentMesh->GetComponentTransform();
	const float Sc = FMath::Max(0.001f, (float)CT.GetScale3D().X);
	const FVector P = CT.InverseTransformPosition(WorldPoint);
	const FVector Dir = CT.InverseTransformVectorNoScale(WorldDir.GetSafeNormal());
	const float R = FMath::Clamp(45.f + Strength * 3.5f, 50.f, 120.f) / Sc;          // reach of the crumple
	const float Depth = FMath::Clamp(Strength * 2.2f, 5.f, 38.f) / Sc;               // how far metal goes in
	const float R2 = R * R;
	for (int32 s = 0; s < DentSections.Num(); ++s)
	{
		FDentSection& D = DentSections[s];
		TArray<uint8> Moved; Moved.SetNumZeroed(D.V.Num());
		bool bAny = false;
		for (int32 i = 0; i < D.V.Num(); ++i)
		{
			const float d2 = FVector::DistSquared(D.V[i], P);
			if (d2 >= R2) continue;
			const float f = FMath::Square(1.f - FMath::Sqrt(d2) / R);
			// position-based noise: identical for duplicated seam vertices, gives buckled, uneven metal
			const float Nz = FMath::PerlinNoise3D(D.V[i] * (Sc * 0.06f));
			D.V[i] += Dir * Depth * f * (0.7f + 0.6f * Nz) + FVector(0, 0, -Depth * 0.15f * f);
			Moved[i] = 1; bAny = true;
		}
		if (!bAny) continue;
		// re-shade the crumpled area so dents catch the light
		TArray<FVector> Acc; Acc.SetNumZeroed(D.V.Num());
		for (int32 t = 0; t + 2 < D.T.Num(); t += 3)
		{
			const int32 a = D.T[t], b = D.T[t + 1], c = D.T[t + 2];
			if (!(Moved[a] | Moved[b] | Moved[c])) continue;
			const FVector Fn = FVector::CrossProduct(D.V[c] - D.V[a], D.V[b] - D.V[a]);
			Acc[a] += Fn; Acc[b] += Fn; Acc[c] += Fn;
		}
		for (int32 i = 0; i < D.V.Num(); ++i)
			if (Moved[i] && !Acc[i].IsNearlyZero())
			{
				FVector Nn = Acc[i].GetSafeNormal();
				if (FVector::DotProduct(Nn, D.N[i]) < 0.f) Nn = -Nn;
				D.N[i] = Nn;
			}
		DentMesh->UpdateMeshSection(s, D.V, D.N, D.UV, TArray<FColor>(), D.Tan);
		// safety glass on the hit side shatters: goes milky and crazed
		if (Strength > 6.f && GlassBroken.IsValidIndex(s) && !GlassBroken[s])
		{
			UMaterialInterface* M = DentMesh->GetMaterial(s);
			const FString Nm = M ? M->GetName().ToLower() : FString();
			if (Nm.Contains(TEXT("glass")) || Nm.Contains(TEXT("window")) || Nm.Contains(TEXT("glas")) || Nm.Contains(TEXT("windshield")))
			{
				static TWeakObjectPtr<UMaterialInstanceDynamic> Shattered;
				if (!Shattered.IsValid()) { Shattered = AM2Road::MakeColorMaterial(GetTransientPackage(), FLinearColor(0.62f, 0.66f, 0.68f), 0.55f, 0.1f); Shattered->AddToRoot(); }
				DentMesh->SetMaterial(s, Shattered.Get());
				GlassBroken[s] = 1;
			}
		}
	}
	// a big enough blow tears the crumpled panel clean off
	if (Strength > 9.f) TearPanel(P, R * FMath::Clamp(Strength / 40.f, 0.3f, 0.6f), WorldDir, Strength);
}

void AM2Car::TearPanel(const FVector& P, float Radius, const FVector& PushDirWorld, float Strength)
{
	if (!DentMesh) return;
	const float R2 = Radius * Radius;
	UProceduralMeshComponent* Piece = nullptr;
	AActor* Holder = nullptr;
	TArray<FVector> Hull;
	for (int32 s = 0; s < DentSections.Num(); ++s)
	{
		FDentSection& D = DentSections[s];
		TArray<int32> Keep, Torn;
		Keep.Reserve(D.T.Num());
		for (int32 t = 0; t + 2 < D.T.Num(); t += 3)
		{
			const int32 a = D.T[t], b = D.T[t + 1], c = D.T[t + 2];
			const FVector Cen = (D.V[a] + D.V[b] + D.V[c]) / 3.f;
			// ragged edge: noise on the tear radius
			const float Rag = 1.f + 0.35f * FMath::PerlinNoise3D(Cen * 0.05f);
			if (FVector::DistSquared(Cen, P) < R2 * Rag * Rag) { Torn.Add(a); Torn.Add(b); Torn.Add(c); }
			else { Keep.Add(a); Keep.Add(b); Keep.Add(c); }
		}
		if (Torn.Num() == 0) continue;
		if (!Piece)
		{
			FActorSpawnParameters SP; SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
			Holder = GetWorld()->SpawnActor<AActor>(AActor::StaticClass(), DentMesh->GetComponentTransform(), SP);
			if (!Holder) return;
			Piece = NewObject<UProceduralMeshComponent>(Holder);
			Holder->SetRootComponent(Piece);
			Piece->RegisterComponent();
			Piece->SetWorldTransform(DentMesh->GetComponentTransform());
			Piece->bUseComplexAsSimpleCollision = false;
		}
		// compact the torn triangles into their own vertex list
		TMap<int32, int32> Remap;
		TArray<FVector> PV, N; TArray<FVector2D> UV; TArray<FProcMeshTangent> Tan; TArray<int32> T;
		for (int32 Idx : Torn)
		{
			int32* Found = Remap.Find(Idx);
			if (!Found)
			{
				Found = &Remap.Add(Idx, PV.Num());
				PV.Add(D.V[Idx]); N.Add(D.N[Idx]); UV.Add(D.UV.IsValidIndex(Idx) ? D.UV[Idx] : FVector2D::ZeroVector);
				if (D.Tan.IsValidIndex(Idx)) Tan.Add(D.Tan[Idx]);
				Hull.Add(D.V[Idx]);
			}
			T.Add(*Found);
		}
		if (Tan.Num() != PV.Num()) Tan.Reset();
		const int32 PS = Piece->GetNumSections();
		Piece->CreateMeshSection(PS, PV, T, N, UV, TArray<FColor>(), Tan, false);
		Piece->SetMaterial(PS, DentMesh->GetMaterial(s));
		// the body keeps a hole where it came from
		D.T = Keep;
		DentMesh->CreateMeshSection(s, D.V, D.T, D.N, D.UV, TArray<FColor>(), D.Tan, false);
	}
	if (!Piece || Hull.Num() < 4) { if (Holder) Holder->Destroy(); return; }
	if (Hull.Num() > 200) { TArray<FVector> Thin; for (int32 i = 0; i < Hull.Num(); i += Hull.Num() / 200 + 1) Thin.Add(Hull[i]); Hull = Thin; }
	Piece->AddCollisionConvexMesh(Hull);
	Piece->SetCollisionObjectType(ECC_PhysicsBody);
	Piece->SetCollisionResponseToAllChannels(ECR_Ignore);
	Piece->SetCollisionResponseToChannel(ECC_WorldStatic, ECR_Block);
	Piece->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
	Piece->SetSimulatePhysics(true);
	Piece->SetMassOverrideInKg(NAME_None, 12.f, true);
	const FVector Base = Box->IsSimulatingPhysics() ? Box->GetPhysicsLinearVelocity() : GetActorForwardVector() * (FMath::Abs(V) * 100.f);
	const FVector Out = -PushDirWorld.GetSafeNormal();   // flies away from the car, back toward the hit
	Piece->SetPhysicsLinearVelocity(Base * 0.8f + (Out * 0.7f + FVector(0, 0, 0.6f)).GetSafeNormal() * (250.f + Strength * 25.f));
	Piece->SetPhysicsAngularVelocityInDegrees(FMath::VRand() * FMath::FRandRange(180.f, 600.f));
	Holder->SetLifeSpan(25.f);
}

void AM2Car::Knock(float LatSpeed, float YawRate, float SpeedLoss)
{
	if (bWreck) return;
	KnockVX += LatSpeed;
	KnockYawRate += YawRate;
	KnockTime = 2.5f;
	V = (V >= 0.f ? 1.f : -1.f) * FMath::Max(0.f, FMath::Abs(V) - SpeedLoss);
	SetBraking(true);
}

void AM2Car::BecomeWreck(const FVector& DeltaV, const FVector& At)
{
	if (bWreck) return;
	bWreck = true;
	WreckTime = 0;
	// the car keeps the speed it was doing: a crash is momentum, not a dead stop
	FVector Fwd = FM2RoadData::Get().Forward(S);
	const FVector Carried = Fwd * (V * 100.0) + Fwd * (KnockVX * 0.0);
	const FVector Lateral = FVector::CrossProduct(FVector::UpVector, Fwd).GetSafeNormal() * (KnockVX * 100.0);
	V = 0;
	KnockTime = 0;
	SetIndicator(0);
	Box->SetCollisionProfileName(TEXT("PhysicsActor"));
	Box->SetSimulatePhysics(true);
	const float Mass = Spec(Type).bBig ? 9000.f : 1250.f;
	Box->SetMassOverrideInKg(NAME_None, Mass, true);
	Box->SetLinearDamping(0.05f);
	Box->SetAngularDamping(0.35f);
	// tyres scrub on tarmac (box would otherwise skate), low centre of mass so it spins more than it flips
	static TWeakObjectPtr<UPhysicalMaterial> Scrub;
	if (!Scrub.IsValid()) { Scrub = NewObject<UPhysicalMaterial>(GetTransientPackage()); Scrub->AddToRoot(); Scrub->Friction = 0.75f; Scrub->Restitution = 0.12f; }
	Box->SetPhysMaterialOverride(Scrub.Get());
	Box->SetCenterOfMass(FVector(0, 0, -Box->GetUnscaledBoxExtent().Z * 0.7f));
	Box->SetPhysicsLinearVelocity(Carried + Lateral);
	Box->SetPhysicsAngularVelocityInDegrees(FVector(0, 0, KnockYawRate));
	// the hit itself, applied where it happened: an off-centre blow spins the car, a low one can roll it
	FVector Where = At.IsNearlyZero() ? GetActorLocation() : At;
	const bool bViolent = DeltaV.Z > 100.f;
	if (!bViolent)
	{
		// ordinary crash: the car stays on its wheels; it slides and spins (pitch / roll locked)
		Box->BodyInstance.bLockXRotation = true;
		Box->BodyInstance.bLockYRotation = true;
		Box->BodyInstance.SetDOFLock(EDOFMode::SixDOF);
		Where.Z = Box->GetCenterOfMass().Z;   // push at the balance point: no wheelies
	}
	Box->AddImpulseAtLocation(DeltaV * Mass, Where);
	// only a violent blow (big upward component) gets a random tumble
	if (DeltaV.Z > 100.f) Box->AddAngularImpulseInDegrees(FVector(FMath::FRandRange(-30.f, 30.f), FMath::FRandRange(-15.f, 15.f), 0) * Mass, NAME_None);
	SetBraking(true);
}

bool AM2Car::bNightMode = false;

void AM2Car::SetBraking(bool bOn)
{
	bBrakeOn = bOn;
	if (BrakeMat) BrakeMat->SetScalarParameterValue(TEXT("Emissive"), bOn ? 25.f : 6.f);
	for (UStaticMeshComponent* P : BrakeParts) if (P) P->SetVisibility(bOn || bNightMode);
}

void AM2Car::ApplyNight()
{
	if (HeadMat) HeadMat->SetScalarParameterValue(TEXT("Emissive"), 60.f);
	for (UStaticMeshComponent* P : HeadParts) if (P) P->SetVisibility(bNightMode);
	SetBraking(bBrakeOn);
}

void AM2Car::SetNightAll(UWorld* World, bool bNight)
{
	bNightMode = bNight;
	for (TActorIterator<AM2Car> It(World); It; ++It) It->ApplyNight();
}

void AM2Car::SetIndicator(int32 Dir) { IndicatorDir = Dir; }

void AM2Car::SetBeacons(bool bOn)
{
	bBeacons = bOn;
	if (!bOn && LightRed)
	{
		LightRed->SetIntensity(0);
		LightBlue->SetIntensity(0);
		BeaconRed->SetScalarParameterValue(TEXT("Emissive"), 0);
		BeaconBlue->SetScalarParameterValue(TEXT("Emissive"), 0);
	}
}

void AM2Car::SetSiren(bool bOn, float Volume)
{
	if (!Siren || !Siren->Sound) return;
	if (bOn && !Siren->IsPlaying()) Siren->Play();
	if (!bOn && Siren->IsPlaying()) Siren->Stop();
	Siren->SetVolumeMultiplier(FMath::Max(0.01f, Volume));
}

void AM2Car::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	Clock += DeltaSeconds;

	// indicators blink at 1.5 Hz (hazards on wrecks)
	const bool bBlink = FMath::Fmod(Clock, 0.66f) < 0.33f;
	const int32 Dir = (bWreck || KnockTime > 0.f) ? 2 : IndicatorDir;
	UpdateLampVisibility(bBlink && (Dir == -1 || Dir == 2), bBlink && (Dir == 1 || Dir == 2));

	if (bBeacons && LightRed)
	{
		// 5 Hz alternating red/blue
		const bool bA = FMath::Fmod(Clock, 0.2f) < 0.1f;
		LightRed->SetIntensity(bA ? 60000.f : 0.f);
		LightBlue->SetIntensity(bA ? 0.f : 60000.f);
		BeaconRed->SetScalarParameterValue(TEXT("Emissive"), bA ? 60.f : 0.5f);
		BeaconBlue->SetScalarParameterValue(TEXT("Emissive"), bA ? 0.5f : 60.f);
	}

	// donkey legs walk
	if (Legs.Num() == 4)
	{
		const float Ph = Clock * FMath::Max(1.f, FMath::Abs(V)) * 2.2f;
		for (int32 i = 0; i < 4; ++i)
		{
			const float Sw = FMath::Sin(Ph + ((i == 0 || i == 3) ? 0.f : PI)) * 25.f;
			Legs[i]->SetRelativeRotation(FRotator(Sw, 0, 0));
		}
	}
}
